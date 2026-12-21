import { type ReactNode, useEffect, useMemo, useState } from "react";
import { t } from "@/i18n";
import type { GalleryItem, StageName, View } from "@/api/types";
import { listShows, useDisplay } from "@/lib/display";
import { takeFocusImage } from "@/lib/focusBack";
import { go, imageLoupe, type PlanRef } from "@/lib/route";
import { keepAmong } from "@/lib/loupeAmong";
import { orderImages } from "@/lib/shown";
import { useViewArea } from "@/lib/useZoomPan";
import { useBackdrop, useImageOrder, useLastObject, useTableFind } from "@/lib/viewState";
import { SignedScale } from "@/flow/SignedScale";
import { galleryScale, pictureNames, pictureShown, sampleBackdrop } from "@/lib/backdrop";
import { GalleryCard } from "./GalleryCard";
import { GalleryTable } from "./GalleryTable";
import { ImageListHead } from "./ListHead";
import { attributeColumns } from "@/lib/table";
import { usePlanLabels, usePlanSeen } from "@/lib/planParts";

export interface Ring {
  on: boolean;

  done?: boolean;
  label: string;
  set: (on: boolean) => void;
}

export interface CardMarks {
  highlighted?: boolean;
  tag?: string;
  going?: string;
  targeted?: boolean;
}

export function ImageSet({
  datasetId,
  items,
  view,
  colors,
  plan,
  eyePlan = plan,
  title,
  note,
  warning,
  stage,
  recordId,
  table: tableOffered = true,
  picking,
  marks,
  cardAction,
  stepWithin = false,
}: {
  datasetId: string;

  items: GalleryItem[];

  view: View;
  colors: Record<string, string>;

  plan: PlanRef | null;

  eyePlan?: PlanRef | null;
  title?: string;

  note?: string;

  warning?: string;

  stage?: StageName;

  recordId?: string | null;

  table?: boolean;

  picking?: { use: boolean; ringOf: (item: GalleryItem) => Ring | null };
  marks?: (item: GalleryItem) => CardMarks;

  cardAction?: (item: GalleryItem) => ReactNode;

  stepWithin?: boolean;
}) {
  const display = useDisplay();

  const labels = usePlanLabels(datasetId, usePlanSeen(datasetId, plan));
  const valuesShown = useMemo(() => attributeColumns(items, labels).length > 0, [items, labels]);
  const shows = listShows(display, tableOffered, valuesShown);
  const [order] = useImageOrder(datasetId);
  const find = useTableFind(datasetId, stage ?? "set");
  const [lastObject] = useLastObject(datasetId);
  const shown = orderImages(items, order);

  const pictures = useMemo(() => pictureNames(items), [items]);
  const sample = sampleBackdrop(items);
  const [backdrop] = useBackdrop(datasetId, sample);
  const scale = useMemo(() => galleryScale(items, backdrop), [items, backdrop]);

  const [cards, setCards] = useState<HTMLDivElement | null>(null);
  const cardsRef = useMemo(() => ({ current: cards }), [cards]);
  const cardsWidth = useViewArea(cardsRef).width;

  useEffect(() => {
    const id = takeFocusImage();
    if (id)
      document
        .querySelector<HTMLElement>(`[data-image="${CSS.escape(id)}"] [role="button"]`)
        ?.focus({ preventScroll: shows.table && Boolean(lastObject) });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const open = (imageId: string, objectId: string | null = null) => {
    const item = items.find((i) => i.image.id === imageId);
    const record = recordId ?? (view === "run" ? (item?.badge.record_id ?? null) : null);
    if (stepWithin)
      keepAmong(
        datasetId,
        shown.map((i) => i.image.id),
      );
    go({
      screen: "loupe",
      datasetId,
      ...imageLoupe(imageId, plan, record, stage),
      ...(objectId ? { objectId } : {}),
      ...(stepWithin ? { among: true } : {}),
    });
  };
  return (
    <section className="flex flex-col gap-3">
      <ImageListHead
        datasetId={datasetId}
        plan={eyePlan}
        title={title}
        note={note}

        cardMax={shows.cards && cards ? Math.round((cardsWidth - 12) / 2) + 10 : undefined}
        table={tableOffered}
        valuesShown={valuesShown}
        pictures={pictures}
        sample={sample}
      />
      {shows.cards && scale.limit && (
        <div className="flex justify-end">
          <SignedScale limit={scale.limit} />
        </div>
      )}
      {warning && <p className="m-0 text-body">{warning}</p>}
      {shows.cards && (
        <div
          ref={setCards}
          className="grid gap-3"
          style={{
            gridTemplateColumns: `repeat(${stepWithin && shown.length > 1 && shown.length <= 3 ? "auto-fit" : "auto-fill"}, minmax(min(${display.cardSize}px, 100%), 1fr))`,
          }}
        >
          {shown.map((item) => {
            const ring = picking?.ringOf(item) ?? null;
            return (
              <GalleryCard
                key={item.image.id}
                item={item}
                view={view}
                colors={colors}
                activeOutput={backdrop && pictures.includes(backdrop) ? backdrop : undefined}
                picture={(side) => pictureShown(datasetId, item, backdrop, side, scale)}
                chosen={ring?.on}
                ringLabel={ring?.label}
                ringUse={picking?.use}
                ringDone={ring?.done}
                onChoose={ring ? (on) => ring.set(on) : undefined}
                {...marks?.(item)}
                onOpen={() => open(item.image.id)}
              >
                {item.sample_values && (
                  <div className="flex flex-col gap-1 text-small break-words">
                    <b>{t("sample.example")}</b>
                    {Object.entries(item.sample_values).map(([name, v]) => (
                      <div key={name}>
                        <b>{name}</b> {typeof v === "string" ? v : JSON.stringify(v)}
                      </div>
                    ))}
                  </div>
                )}
                {cardAction?.(item)}
              </GalleryCard>
            );
          })}
        </div>
      )}
      {shows.table && (
        <GalleryTable
          items={shown}
          labels={labels}
          view={view}
          colors={colors}
          find={find}
          lastObject={lastObject}
          picking={
            picking && {
              use: picking.use,
              ringOf: (imageId) => {
                const item = items.find((i) => i.image.id === imageId);
                return item ? picking.ringOf(item) : null;
              },
            }
          }
          onOpen={open}
        />
      )}
    </section>
  );
}
