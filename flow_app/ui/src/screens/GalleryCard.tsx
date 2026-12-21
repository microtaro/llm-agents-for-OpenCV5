import { useExampleText } from "@/i18n/exampleText";
import { type ReactNode, useEffect } from "react";
import { thumbnailUrl } from "@/api/client";
import type { Badge, GalleryItem, View } from "@/api/types";
import { OutputThumbnail } from "@/flow/OutputThumbnail";
import { previewLabel, spatial } from "@/flow/preview";
import { FlowImage } from "@/flow/FlowImage";
import type { ShownPicture } from "@/lib/backdrop";
import { Shapes } from "@/components/Shapes";
import { ChooseRing } from "@/components/ChooseRing";
import { t, when } from "@/i18n";
import { labelCounts, useDisplay } from "@/lib/display";
import { usePreviewZoom } from "@/components/ZoomBox";
import { modelLabel, spentText, versionOf } from "@/lib/runChoice";

const PILL = "whitespace-nowrap rounded-md px-1.5 text-note leading-[1.6]";
const LOOK: Record<string, string> = {
  good: `${PILL} bg-annotated text-fill-ink`,
  bad: `${PILL} bg-failed text-fill-ink`,
  busy: `${PILL} bg-processing text-bright-fill-ink`,
  none: `${PILL} border border-line bg-surface text-muted-foreground`,

  annotated: `${PILL} border border-ink bg-surface text-ink`,
};

export function pillsOf(item: GalleryItem): { look: string; text: string }[] | null {
  const { badge } = item;
  const first = {
    look: badge.by === "human" ? LOOK.good : LOOK.annotated,

    text: t(
      badge.by === "human"
        ? "badge.result.human"
        : badge.by === "import"
          ? "badge.result.imported"
          :
            badge.trial
            ? "badge.bySample"
            : "badge.byAi",
    ),
  };
  if (badge.succeeded) return [first];
  return null;
}

export function shownPills(item: GalleryItem, view: View): { look: string; text: string }[] {
  const pills = view === "run" || view === "production" ? pillsOf(item) : null;
  if (pills) return pills;
  const { look, text } = describe(item, view);
  return text ? [{ look, text }] : [];
}

export function failuresOf(item: GalleryItem): { short: string; full: string } | null {
  return failuresText(item.badge.failures);
}

export function failuresText(failures: Badge["failures"]): { short: string; full: string } | null {
  if (!failures?.parts.length) return null;
  const parts = failures.parts
    .map((p) => t("failures.part", { revision: p.revision, count: p.count }))
    .join(t("failures.join"));
  return {
    short: t("failures.short", { parts }),
    full: failures.reason ? t("failures.line", { parts, reason: failures.reason }) : "",
  };
}

export function showGoing(going: string | undefined, badge: Pick<Badge, "waiting">): boolean {
  return Boolean(going) && !badge.waiting;
}

export function describe(item: GalleryItem, view: View): { look: string; text: string } {
  const { badge } = item;
  const look =
    {
      detected: LOOK.good,
      not_detected: LOOK.good,
      failed: LOOK.bad,
      running: LOOK.busy,
    }[badge.kind] ?? LOOK.none;
  const text =
    view === "images"
      ? ""
      :
        badge.kind === "stale" && badge.earlier_revision
        ? t("badge.stale.version", { revision: badge.earlier_revision })
        : t(`badge.${badge.kind}`);
  return { look, text };
}

export function cardLine(
  item: GalleryItem,
  view: View,
  word: (s: string) => string = (s) => s,
): string {
  const { badge, annotations } = item;

  const took =
    view === "run" && badge.elapsed_ms ? spentText(badge.elapsed_ms, badge.cost_usd) : "";

  const from =
    (badge.kind === "stale" && badge.record_at) || (view !== "images" && badge.record_at)
      ? t("badge.result", {
          number: badge.record_number ?? "",
          version: badge.record_revision == null ? "" : versionOf(badge.record_revision),
          time: when(badge.record_at),
          model: modelLabel(badge.record_kind, badge.trial),
        })
      : "";
  return [
    took,

    badge.trial ? t("badge.trial") : "",

    badge.other ? t("badge.otherCriteria") : "",
    from,
    labelCounts(annotations, word),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function thumbnailSide(cardSize: number): number {
  return cardSize <= 240 ? 480 : cardSize <= 500 ? 1024 : 2048;
}

export function GalleryCard({
  item,
  view,
  chosen,
  ringLabel,
  ringUse = false,
  ringDone = false,
  onChoose,
  targeted = false,
  colors,
  onOpen,
  highlighted = false,
  going,
  tag,
  picture,
  activeOutput,
  children,
}: {
  item: GalleryItem;
  view: View;

  chosen?: boolean;

  ringLabel?: string;

  ringUse?: boolean;

  ringDone?: boolean;
  onChoose?: (on: boolean) => void;

  targeted?: boolean;
  colors: Record<string, string>;
  onOpen: () => void;

  going?: string;

  highlighted?: boolean;

  tag?: string;

  children?: ReactNode;

  activeOutput?: string;
  picture?: (side: number) => ShownPicture | undefined;
}) {
  const word = useExampleText();
  const zoom = usePreviewZoom<HTMLDivElement>(onOpen);

  const { epoch, cardSize } = useDisplay();
  const { reset } = zoom;
  useEffect(() => reset(), [epoch, reset]);
  const line = cardLine(item, view, word);
  const side = thumbnailSide(cardSize * zoom.view.scale);
  const shown = picture?.(side);

  return (
    <div
      data-image={item.image.id}

      className={`flex flex-col overflow-hidden rounded-md border bg-sheet ${targeted ? "border-action ring-4 ring-action" : chosen ? "border-ink ring-2 ring-ink" : highlighted ? "border-action ring-2 ring-action" : "border-line"}`}
    >
      <div
        ref={zoom.ref}
        role="button"
        tabIndex={0}
        aria-label={t("gallery.open", { name: item.image.name })}
        onKeyDown={(event) => event.key === "Enter" && onOpen()}
        data-zoom-surface={zoom.view.scale}
        title={t("picture.zoomHint")}
        {...zoom.events}
        className={`relative aspect-square select-none overflow-hidden bg-backdrop ${zoom.view.scale > 1 ? "touch-none cursor-grab active:cursor-grabbing" : "touch-pan-y cursor-zoom-in"}`}
      >
        {chosen !== undefined && (
          <ChooseRing
            chosen={chosen}
            label={ringLabel ?? t("select.one", { name: item.image.name })}
            use={ringUse}
            done={ringDone}
            onChoose={(on) => onChoose?.(on)}
          />
        )}
        {shown && !shown.overlay && !shown.empty && (

          <span
            className="absolute top-1.5 right-1.5 z-10 max-w-[70%] truncate rounded bg-surface/90 px-1.5 text-note text-ink"
            title={
              shown.preview
                ? previewLabel(shown.preview)
                : t("picture.apart", { name: word(shown.name) })
            }
          >
            {shown.preview
              ? previewLabel(shown.preview)
              : shown.count > 1
                ? t("picture.apartMany", { name: word(shown.name), count: shown.count })
                : word(shown.name)}
          </span>
        )}
        {tag && (
          <span className="absolute bottom-1.5 left-1.5 z-10 rounded bg-processing px-1.5 text-note font-bold text-ink">
            {tag}
          </span>
        )}
        { }
        {showGoing(going, item.badge) && (
          <span
            className={`absolute right-1.5 bottom-1.5 z-10 ${going === "running" ? LOOK.busy : LOOK.none}`}
          >
            {t(`badge.${going}`)}
          </span>
        )}
        <div className="absolute inset-0 origin-top-left" style={{ transform: zoom.transform }}>
          {shown?.empty || (!shown && activeOutput) ? (
            <span
              data-gallery-empty={shown?.empty ? "list" : "missing"}
              className="grid size-full place-items-center text-center text-body text-slate-200"
            >
              {shown?.empty ? t("out.emptyPicture") : t("out.noOutput")}
            </span>
          ) : shown?.preview ? (
            <div
              data-gallery-preview={shown.preview.mode}
              className="pointer-events-none size-full"
            >
              {shown.preview.count || spatial(shown.preview.mode) ? (
                <OutputThumbnail
                  image={{ ...item.image, image_id: item.image.id }}
                  saved={{ preview: shown.preview }}
                  scale={shown.scale}
                />
              ) : (
                <span className="grid size-full place-items-center text-small text-slate-200">
                  {t("chart.empty")}
                </span>
              )}
            </div>
          ) : (
            <FlowImage
              src={shown?.url ?? thumbnailUrl(item.image.id, side)}
              alt={item.image.name}

              loading="lazy"
              decoding="async"
              draggable={false}
              className="block size-full object-contain"
            />
          )}
          {((!shown && !activeOutput) || shown?.overlay) && (
            <ShapesInBox item={item} colors={colors} zoom={zoom.view.scale} cardSize={cardSize} />
          )}
        </div>
      </div>
      <div className="flex flex-col gap-px px-2.5 py-1.5">
        { }
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="min-w-[6rem] flex-1 truncate text-body font-semibold"
            title={item.image.name}
          >
            {item.image.name}
          </span>
          {shownPills(item, view).map((pill) => (
            <span key={pill.text} className={pill.look}>
              {pill.text}
            </span>
          ))}
        </div>
        { }
        <div className="truncate text-xs text-muted-foreground" title={line || undefined}>
          {line || "—"}
        </div>
        {failuresOf(item) && (
          <div className="truncate text-xs text-failed" title={failuresOf(item)?.full}>
            {failuresOf(item)?.full || failuresOf(item)?.short}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

function ShapesInBox({
  item,
  colors,
  zoom,
  cardSize,
}: {
  item: GalleryItem;
  colors: Record<string, string>;
  zoom: number;
  cardSize: number;
}) {
  const { width, height } = item.image;
  const wide = width >= height;
  return (
    <div
      className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      style={{
        width: wide ? "100%" : `${(width / height) * 100}%`,
        height: wide ? `${(height / width) * 100}%` : "100%",
      }}
    >
      <Shapes
        width={width}
        height={height}
        annotations={item.annotations}
        colors={colors}

        shownHeight={wide ? (cardSize * height) / width : cardSize}
        zoom={zoom}
      />
    </div>
  );
}
