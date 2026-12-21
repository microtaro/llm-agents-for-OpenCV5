import { useExampleText } from "@/i18n/exampleText";
import { useState } from "react";
import { Maximize2 } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import type { DatasetImage } from "@/api/types";
import { ZoomGroup } from "@/components/ZoomBox";
import { t } from "@/i18n";
import { useApi } from "@/lib/useApi";
import { previewScale } from "./OutputThumbnail";
import { wideOutput } from "./galleryView";
import { regionStatsUrl } from "./RegionValues";
import { boxLabel, ReviewPicture } from "./ReviewExamples";
import { outputValueLabel, resultFile, type Box, type Saved } from "./outcomes";
import {
  hasReportPicture,
  nativePicture,
  samePictureFrame,
  vicinity,
  type ReportRegion,
  type sharedRegion,
} from "./report";

type Picture = { title: string; run: string; value?: Saved };
type Props = {
  dataset: string;
  image: DatasetImage;
  output: string;
  current: Picture;
  previous?: Picture;
};

function Pictures({
  dataset,
  image,
  output,
  current,
  previous,
  box,
  hint,
  label,
  locations,
}: Props & { box?: Box; hint?: Box; label?: string; locations?: { box: Box; number: number }[] }) {
  const word = useExampleText();
  const value = current.value;
  const input =
    (box || locations?.length) &&
    nativePicture(value) &&
    (!value?.frame || value.frame === "camera") &&
    value?.shape?.[0] === image.height &&
    value.shape[1] === image.width;
  const pictures: Picture[] = [
    ...(input ? [{ run: "", title: t("review.input"), value: { marks: [] } }] : []),
    ...(previous ? [previous] : []),
    current,
  ];
  const scale = previewScale(pictures.map((p) => p.value));
  const cells = pictures.map(({ run, title, value }) => {
    const bounds = value && boxLabel(value);
    return (
      <figure className="report-figure" key={run || "input"}>
        <figcaption>
          <b>{title}</b>
          {!box && run && value && (!value.shape || value.preview) && (
            <span>{outputValueLabel(value)}</span>
          )}
        </figcaption>
        {value && hasReportPicture(value) ? (
          <ReviewPicture
            {...{ dataset, run, image, output, scale, box, hint }}
            regions={!run || !input ? locations : undefined}
            saved={value}
            alt={[image.name, run && word(output), label, title].filter(Boolean).join(" · ")}
          />
        ) : (
          <div className="report-no-picture">
            {value ? outputValueLabel(value) : t("report.missing")}
          </div>
        )}
        {bounds && <div className="report-area text-muted-foreground">{bounds}</div>}
      </figure>
    );
  });
  const linked =
    box ||
    input ||
    samePictureFrame(value, previous?.value) ||
    (value?.marks &&
      previous?.value?.marks &&
      (value.frame ?? "camera") === "camera" &&
      (previous.value.frame ?? "camera") === "camera");
  return (
    <div
      className="report-pictures"
      data-crop={box?.join(",")}
      data-count={pictures.length}
      data-wide={!box && wideOutput(pictures.map((p) => p.value))}
    >
      {linked ? <ZoomGroup>{cells}</ZoomGroup> : cells}
    </div>
  );
}

function RegionChange(
  props: Props & {
    previous: Picture;
    region: NonNullable<ReturnType<typeof sharedRegion>>;
  },
) {
  const {
    dataset,
    image,
    output,
    previous,
    current,
    region: { name, box },
  } = props;
  const url = (run: string) =>
    regionStatsUrl(resultFile(dataset, run, image.image_id, output, 0), box);
  const a = useApi<{ foreground?: number }>(url(previous.run));
  const b = useApi<{ foreground?: number }>(url(current.run));
  const [expanded, setExpanded] = useState(false);
  if (a.previous || b.previous || a.data?.foreground == null || b.data?.foreground == null)
    return null;
  const label = t("report.inside", { name });
  return (
    <details
      className="report-area"
      data-report-region
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>
        {label}　{a.data.foreground.toLocaleString()} → {b.data.foreground.toLocaleString()}
      </summary>
      {expanded && (
        <Pictures
          {...props}
          label={label}
          box={vicinity(box, image.width, image.height)}
          hint={box}
        />
      )}
    </details>
  );
}

export function ReportPictures({
  regions,
  region,
  changed,
  ...props
}: Props & {
  regions: ReportRegion[];
  region?: ReturnType<typeof sharedRegion>;
  changed: boolean;
}) {
  const { previous, current } = props;
  const compare = changed ? previous : undefined;
  const [offset, setOffset] = useState(0);
  const [whole, setWhole] = useState(false);
  const [enlarged, setEnlarged] = useState<number>();
  const compatible = !compare || samePictureFrame(previous?.value, current.value);
  const visible = regions.slice(offset, offset + 2);
  const controls = (
    <div className="ml-auto flex items-center gap-3 text-small">
      {regions.length > 2 && (
        <select
          className="review-select"
          aria-label={t("report.inspected")}
          data-report-areas
          value={offset}
          onChange={(e) => setOffset(Number(e.target.value))}
        >
          {Array.from({ length: Math.ceil(regions.length / 2) }, (_, i) => {
            const start = i * 2 + 1;
            return (
              <option value={start - 1} key={start}>
                {t("report.cropPage", {
                  range: start === regions.length ? String(start) : start + "–" + (start + 1),
                  total: regions.length,
                })}
              </option>
            );
          })}
        </select>
      )}
      {!!regions.length && compatible && (
        <button
          type="button"
          className="review-link"
          data-report-whole
          onClick={() => setWhole(!whole)}
        >
          {t(whole ? "report.backToCrops" : "review.whole")}
        </button>
      )}
    </div>
  );
  const full = (
    <Pictures
      {...props}
      previous={compare}
      locations={
        compatible && visible.length
          ? visible.map(({ box }, i) => ({ box, number: offset + i + 1 }))
          : undefined
      }
    />
  );
  const wide = visible.length > 0 && visible.every((area) => area.box[2] >= 3 * area.box[3]);
  const enlargedArea = enlarged === undefined ? undefined : regions[enlarged];
  return (
    <div className="report-photos">
      {!!regions.length && (
        <div className="report-area-label report-photo-tools">
          {!whole && <span className="text-small text-muted-foreground">{props.image.name}</span>}
          {whole &&
            visible.map((area, i) => (
              <span className="inline-flex items-center gap-2" key={i}>
                <span className="review-badge">{offset + i + 1}</span>
                {area.label ?? t("report.inspected")}
              </span>
            ))}
          {controls}
        </div>
      )}
      {(whole || !regions.length || !compatible) && full}
      {!whole && !!regions.length && (
        <div className="report-areas" data-wide={wide} data-paired={visible.length === 2}>
          {visible.map((area, i) => {
            const number = offset + i + 1;
            const label = area.label ?? t("report.inspected");
            return (
              <section key={area.box.join(",")} data-report-crop={number}>
                <div className="report-area-label">
                  <span className="review-badge">{number}</span>
                  {area.purpose && (
                    <span className="report-purpose">{t(`report.purpose.${area.purpose}`)}</span>
                  )}
                  <b>{label}</b>
                  <button
                    type="button"
                    className="review-link ml-auto text-small"
                    data-area-expand={number}
                    onClick={() => setEnlarged(offset + i)}
                  >
                    <Maximize2 size={14} />
                    {t("report.compareArea")}
                  </button>
                </div>
                <Pictures
                  {...props}
                  label={number + " · " + label}
                  box={area.box}
                  previous={compatible ? compare : undefined}
                />
                {area.observation && <p className="report-observation">{area.observation}</p>}
              </section>
            );
          })}
        </div>
      )}
      {enlargedArea && (
        <Dialog
          full
          title={
            enlarged! +
            1 +
            " · " +
            (enlargedArea.label ?? t("report.inspected")) +
            "　" +
            props.image.name
          }
          open
          onOpenChange={(open) => {
            if (!open) setEnlarged(undefined);
          }}
        >
          <section
            className="report-compare-area"
            data-wide={enlargedArea.box[2] >= 2 * enlargedArea.box[3]}
          >
            <Pictures
              {...props}
              label={enlargedArea.label}
              box={enlargedArea.box}
              previous={compatible ? compare : undefined}
            />
            <div className="px-4 py-2">
              <b>{enlargedArea.observation}</b>
              <p className="mt-1 text-small text-muted-foreground">{t("review.zoomHint")}</p>
            </div>
          </section>
        </Dialog>
      )}
      {previous && region && <RegionChange {...props} previous={previous} region={region} />}
    </div>
  );
}
