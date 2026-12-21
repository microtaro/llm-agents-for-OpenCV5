import { useExampleText } from "@/i18n/exampleText";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useMagnification, ZoomBox, ZoomGroup } from "@/components/ZoomBox";
import { imageUrl } from "@/api/client";
import type { DatasetImage } from "@/api/types";
import type { Box } from "@/flow/flowChanges";
import {
  boxesAgainst,
  type BoxState,
  changedSpots,
  type Concern,
  imageConcern,
  inside,
  type KeptSweep,
  largeTileUrl,
  nearPlace,
  type TrialImage,
} from "@/flow/flowSweep";
import { t, when } from "@/i18n";
import { actorName } from "@/lib/actors";
import { useApi } from "@/lib/useApi";

const PLACE_COLOR = "var(--color-processing)";
const WIDTH: Record<BoxState, number> = { both: 1.5, new: 3, gone: 1.5 };

interface Mark {
  box: Box;
  state: BoxState;
  name: string;
}

interface Spot {
  box: Box;

  theirs: boolean;
}

export function RangePlace({
  datasetId,
  sweep,
  places,
  images,
  value,
  onPlace,
  imageId,
  onImage,
}: {
  datasetId: string;
  sweep: KeptSweep;
  places: Concern[];
  images: DatasetImage[];

  value: number;

  onPlace: (place: Concern) => void;

  imageId: string | null;
  onImage: (imageId: string) => void;
}) {
  const word = useExampleText();
  const [at, setAt] = useState(0);

  const [zoom, setZoom] = useState<number | null>(null);

  const index = !imageId
    ? Math.min(at, places.length - 1)
    : places[at]?.imageId === imageId
      ? at
      : places.findIndex((p) => p.imageId === imageId);
  const picked = imageId ? images.find((i) => i.image_id === imageId) : undefined;
  const place = index >= 0 ? places[index] : picked ? imageConcern(sweep, picked) : undefined;
  const image = images.find((i) => i.image_id === place?.imageId);

  const [showing, setShowing] = useState(place?.key);
  if (place?.key !== showing) {
    setShowing(place?.key);
    setZoom(null);
  }
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (place && told.current !== place.key) {
      told.current = place.key;
      onPlace(place);
    }
  });
  const seen = useApi<TrialImage>(
    place
      ? `/v1/datasets/${datasetId}/flow/trials/${encodeURIComponent(sweep.id)}/images/${encodeURIComponent(place.imageId)}`
      : null,
  );
  if (!place || !image) {
    return <p className="m-0 text-muted-foreground">{t("flow.ranges.noPlaces")}</p>;
  }
  const go = (i: number) => {
    setAt(i);
    onImage(places[i].imageId);
  };
  const data = seen.data?.image_id === place.imageId ? seen.data : undefined;
  const colors = data?.colors ?? {};
  const here = data?.values.find((v) => v.value === value);
  const now = data?.values.find((v) => v.value === sweep.now);
  const marks: Mark[] = here
    ? Object.keys(colors).flatMap((name) =>
        boxesAgainst(here.boxes[name] ?? [], now?.boxes[name] ?? []).map((m) => ({
          ...m,
          name,
        })),
      )
    : [];
  const theirs: Spot[] = place.box ? [{ box: place.box, theirs: true }] : [];
  const spots: Spot[] = [
    ...theirs,
    ...(data ? changedSpots(data, sweep.now) : [])
      .filter((box) => !place.box || !inside(box, place.box))
      .map((box) => ({ box, theirs: false })),
  ];
  const opened = zoom === null ? null : Math.min(zoom, spots.length - 1);
  const spot = opened === null ? undefined : spots[opened];
  const moved = (s: Spot, state: BoxState) =>
    marks.filter((m) => m.state === state && inside(m.box, s.box)).length;
  const whole: Box = [0, 0, image.width, image.height];
  const picture = (href: string, view: Box, numbered: boolean) => (
    <CutPicture
      href={href}
      view={view}
      width={image.width}
      height={image.height}
      marks={marks}
      colors={colors}
      spots={numbered ? spots : spot ? [spot] : []}
      numbered={numbered}
      onSpot={numbered ? setZoom : undefined}
      label={t("flow.ranges.alt", { image: place.image, value })}
    />
  );
  const section = word(sweep.step?.section?.name ?? sweep.at);
  return (
    <div className="flex min-h-[18rem] flex-1 gap-3">
      {spot ? (
        <ZoomGroup key={JSON.stringify([image.image_id, spot.box])}>
          <div className="flex min-h-0 min-w-0 flex-1 gap-2">
            <Pane caption={t("flow.ranges.finalBoxes", { value })}>
              {picture(
                imageUrl(image.image_id),
                nearPlace(spot.box, image.width, image.height),
                false,
              )}
            </Pane>
            <Pane
              caption={t("flow.ranges.stepOut", {
                section,
                show: sweep.tiles?.show ?? sweep.at,
                value,
              })}
            >
              {here && sweep.tiles ? (
                picture(
                  largeTileUrl(datasetId, sweep, value, place.image),
                  nearPlace(spot.box, image.width, image.height),
                  false,
                )
              ) : (
                <p className="m-2 text-muted-foreground">{t("flow.ranges.noStepPicture")}</p>
              )}
            </Pane>
          </div>
        </ZoomGroup>
      ) : (
        <Pane
          caption={
            spots.length > 0
              ? t("flow.ranges.overviewHint", { value })
              : t("flow.ranges.noSpots", { value })
          }
        >
          {picture(imageUrl(image.image_id), whole, true)}
        </Pane>
      )}
      <aside className="flex w-72 shrink-0 flex-col gap-2 overflow-y-auto text-small">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={index <= 0}
            onClick={() => go(index - 1)}
            className="rounded-md border border-line px-2 disabled:opacity-40"
          >
            {t("flow.ranges.prev")}
          </button>
          <span className="text-muted-foreground">
            {index >= 0 ? index + 1 : "-"}/{places.length}
          </span>
          <button
            type="button"
            disabled={index >= places.length - 1}
            onClick={() => go(index + 1)}
            className="rounded-md border border-line px-2 disabled:opacity-40"
          >
            {t("flow.ranges.next")}
          </button>
        </div>
        <div className="flex flex-col gap-0.5">
          <b className="text-body">{place.image}</b>
          {index < 0 && (
            <span className="text-tiny text-muted-foreground">{t("flow.ranges.notAPlace")}</span>
          )}
          {place.value !== null && (
            <span className="text-tiny text-muted-foreground">
              {t("flow.ranges.seenAt", { value: place.value })}
            </span>
          )}
          <p className="m-0">
            {place.text ??
              (place.changedAt.length
                ? t("flow.ranges.changedAt", {
                    values: place.changedAt.join(t("flow.ranges.sep")),
                  })
                : t("flow.ranges.sameAtAll"))}
          </p>
          {place.by && place.at && (
            <span className="text-tiny text-muted-foreground">
              {t("flow.ranges.by", { who: actorName(place.by), when: when(place.at) })}
            </span>
          )}
        </div>
        {spots.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <span className="text-tiny text-muted-foreground">
              {t("flow.ranges.spots", { count: spots.length })}
            </span>
            {spot && (
              <button
                type="button"
                onClick={() => setZoom(null)}
                className="self-start rounded-md border border-line px-2 py-0.5"
              >
                {t("flow.ranges.overview")}
              </button>
            )}
            <ol className="m-0 flex list-none flex-col p-0">
              {spots.map((s, i) => (
                <li key={s.box.join(",")}>
                  <button
                    type="button"
                    aria-current={i === opened}
                    onClick={() => setZoom(i)}
                    className={`flex w-full items-baseline gap-2 rounded-sm px-1 text-left ${
                      i === opened ? "bg-sheet font-bold" : ""
                    }`}
                  >
                    <span className="w-5 shrink-0 text-right tabular-nums">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {s.theirs ? t("flow.ranges.theirSpot") : t("flow.ranges.spot")}
                    </span>
                    {here && (
                      <span className="text-tiny tabular-nums text-muted-foreground">
                        {t("flow.ranges.spotMoved", {
                          new: moved(s, "new"),
                          gone: moved(s, "gone"),
                        })}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div className="flex flex-col gap-0.5">
          <span className="text-tiny text-muted-foreground">
            {t("flow.ranges.countsAt", { now: sweep.now, value })}
          </span>
          {!data ? (
            <span className="text-muted-foreground">{t("flow.ranges.reading")}</span>
          ) : !here ? (
            <span className="text-muted-foreground">{t("flow.ranges.notTriedHere")}</span>
          ) : here.refusal ? (
            <span className="text-failed">
              {t("flow.ranges.failedHere", { why: here.refusal })}
            </span>
          ) : (
            Object.keys(colors).map((name) => (
              <span key={name} className="flex items-center gap-1.5">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ background: colors[name] }}
                />
                <span className="min-w-0 flex-1 truncate" title={word(name)}>
                  {word(name)}
                </span>
                <span className="tabular-nums">
                  {now?.objects[name] ?? "-"} → <b>{here.objects[name] ?? 0}</b>
                </span>
              </span>
            ))
          )}
        </div>
        <p className="m-0 text-tiny text-muted-foreground">{t("flow.ranges.lines")}</p>
      </aside>
    </div>
  );
}

function Pane({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <figure className="m-0 flex min-h-0 min-w-0 flex-1 flex-col gap-0.5">
      <figcaption className="text-tiny text-muted-foreground">{caption}</figcaption>
      <ZoomBox label={caption} className="min-h-0 flex-1 rounded-sm bg-sheet">
        {children}
      </ZoomBox>
    </figure>
  );
}

function CutPicture({
  href,
  view,
  width,
  height,
  marks,
  colors,
  spots,
  numbered,
  onSpot,
  label,
}: {
  href: string;
  view: Box;
  width: number;
  height: number;
  marks: Mark[];
  colors: Record<string, string>;
  spots: Spot[];
  numbered: boolean;
  onSpot?: (i: number) => void;
  label: string;
}) {

  const pad = numbered ? Math.max(8, width * 0.015) : 0;
  const { scale } = useMagnification();
  const font = Math.max(12, width * 0.022) / scale;
  return (
    <svg
      viewBox={view.join(" ")}
      preserveAspectRatio="xMidYMid meet"
      className="absolute inset-0 h-full w-full"
      role="img"
      aria-label={label}
    >
      <image href={href} x={0} y={0} width={width} height={height} preserveAspectRatio="none" />
      {marks.map(({ box, state, name }, i) => (
        <rect
          key={`${name}-${state}-${i}`}
          x={box[0]}
          y={box[1]}
          width={box[2]}
          height={box[3]}
          fill="none"
          vectorEffect="non-scaling-stroke"
          style={{
            stroke: colors[name],
            strokeWidth: WIDTH[state] / scale,
            strokeDasharray: state === "gone" ? `${3 / scale} ${3 / scale}` : undefined,
          }}
        />
      ))}
      {spots.map((s, i) => {
        const [x, y, w, h] = [
          s.box[0] - pad,
          s.box[1] - pad,
          s.box[2] + 2 * pad,
          s.box[3] + 2 * pad,
        ];
        return (
          <g
            key={s.box.join(",")}
            onPointerDown={onSpot ? (e) => e.stopPropagation() : undefined}
            onClick={onSpot ? () => onSpot(i) : undefined}
            style={{ cursor: onSpot ? "pointer" : undefined }}
          >
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              vectorEffect="non-scaling-stroke"
              style={{
                fill: "transparent",
                stroke: "#ffffff",
                strokeWidth: (s.theirs ? 4 : 3) / scale,
                opacity: 0.7,
              }}
            />
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              fill="none"
              vectorEffect="non-scaling-stroke"
              style={{
                stroke: PLACE_COLOR,
                strokeWidth: (s.theirs ? 2 : 1.5) / scale,
                strokeDasharray: `${8 / scale} ${4 / scale}`,
              }}
            />
            {numbered && (
              <text
                x={x}
                y={y - font * 0.25}
                style={{
                  fontSize: font,
                  fontWeight: 700,
                  fill: PLACE_COLOR,
                  stroke: "#ffffff",
                  strokeWidth: font * 0.2,
                  paintOrder: "stroke",
                }}
              >
                {i + 1}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
