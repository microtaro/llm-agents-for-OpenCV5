import { PictureZoom } from "@/components/PictureZoom";
import { imageUrl, thumbnailUrl } from "@/api/client";
import type { Badge, Proposal } from "@/api/types";
import { Button } from "@/components/ui/button";
import { t, when } from "@/i18n";
import { changedText } from "@/lib/work";
import { failuresText } from "./GalleryCard";
import { textOf } from "@/lib/values";

type Values = Record<string, unknown>;
interface Shown {
  id: string;
  name: string;
  result?: string | null;

  failures?: Badge["failures"];
}

export function WorkDecision({
  proposal,
  onSeen,
  onRedo,
}: {
  proposal: Proposal;
  onSeen: () => void;

  onRedo: () => void;
}) {
  const preview = (proposal.preview ?? {}) as Values;
  const images = (Array.isArray(preview.images) ? preview.images : []) as Shown[];

  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">
          {t(`work.tool.${proposal.tool}`)} · {t(`work.box.state.${proposal.state}`)} ·{" "}
          {when(proposal.created_at)}
        </span>
        <h3 className="m-0 text-title">{proposal.title}</h3>
        <p className="m-0 text-sm">
          <span className="text-xs text-muted-foreground">{t("work.decision.reason")} </span>
          {proposal.reason}
        </p>
      </div>

      {images.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">
            {t("work.decision.targets", { count: images.length })}
          </span>
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2 p-0">
            {images.map((image) => {
              const failed = failuresText(image.failures);
              return (
                <li
                  key={image.id}
                  className="flex flex-col gap-1 rounded-md border border-line bg-surface p-1"
                >
                  <PictureZoom key={image.id} title={image.name}>
                    {(large) => (
                      <img
                        src={large ? imageUrl(image.id) : thumbnailUrl(image.id, 320)}
                        alt={image.name}
                        loading="lazy"
                        className="aspect-[4/3] w-full rounded-sm bg-backdrop object-contain"
                      />
                    )}
                  </PictureZoom>
                  <span className="truncate text-xs font-semibold">{image.name}</span>
                  {image.result !== undefined && (
                    <span className="text-note text-muted-foreground">
                      {image.result ? t(`work.result.${image.result}`) : t("work.result.none")}
                    </span>
                  )}
                  { }
                  {failed && (
                    <span className="text-note text-failed" title={failed.full || undefined}>
                      {failed.short}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {proposal.changed && (
        <p className="m-0 text-sm">
          {t("work.decision.changedBy", { changes: changedText(proposal.changed) })}
        </p>
      )}
      {proposal.state === "failed" && (
        <p className="m-0 rounded-md border border-failed px-2.5 py-1.5 text-sm">
          {t("work.decision.failed", { message: textOf(proposal.outcome?.message) })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {proposal.state === "failed" ? (
          <>
            <Button variant="primary" onClick={onRedo}>
              {t("work.decision.redo", {
                agent: t(`agent.${proposal.agent}`),
              })}
            </Button>
            {proposal.trouble && <Button onClick={onSeen}>{t("band.dismiss")}</Button>}
          </>
        ) : (
          <span className="text-sm text-muted-foreground">
            {t(`work.box.state.${proposal.state}`)}
            {proposal.decided_at ? ` · ${when(proposal.decided_at)}` : ""}
          </span>
        )}
      </div>
    </div>
  );
}
