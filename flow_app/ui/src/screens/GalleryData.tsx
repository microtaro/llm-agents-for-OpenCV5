import { useExampleText } from "@/i18n/exampleText";
import { useState } from "react";
import { DataView, ViewChoice } from "@/flow/DataView";
import { ValuePicker } from "@/flow/ValuePicker";
import { asMode, previewLabel, type ViewMode, type DataPreview } from "@/flow/preview";
import type { GalleryItem } from "@/api/types";
import type { Outcome } from "@/flow/outcomes";
import { t } from "@/i18n";
import { formatRoute } from "@/lib/route";
import { useApi } from "@/lib/useApi";

export function GalleryData({
  item,
  output,
  datasetId,
  preview,
}: {
  item: GalleryItem;
  output: string;
  datasetId: string;
  preview: DataPreview;
}) {
  const word = useExampleText();
  const [mode, setMode] = useState<ViewMode>();
  const imageId = item.image.id;
  const run = item.badge.flow_run;
  const { data, previous } = useApi<Outcome>(
    run && preview.sampled
      ? "/v1/datasets/" +
          datasetId +
          "/flow/outcomes/" +
          encodeURIComponent(run) +
          "?image=" +
          encodeURIComponent(imageId)
      : null,
  );
  const full =
    (!previous && data?.id === run
      ? data?.results.find((r) => r.image_id === imageId)?.outputs[output]?.preview
      : undefined) ?? preview;
  return (
    <section className="flex min-w-0 flex-1 flex-col gap-2 p-4" data-gallery-detail={full.mode}>
      {run && <ValuePicker output={output} preview={full} />}
      <header className="flex flex-wrap items-center gap-3 text-body">
        <b>{word(output)}</b>
        <span className="mr-auto text-muted-foreground">{previewLabel(full)}</span>
        <ViewChoice preview={full} mode={mode} choose={setMode} />
        {run && (
          <a
            className="text-action underline"
            href={formatRoute({
              screen: "flow",
              datasetId,
              shown: null,
              imageId,
              result: run,
              output,
              against: "",
            })}
          >
            {t("out.results")}
          </a>
        )}
      </header>
      <div className="relative min-h-64 flex-1 overflow-hidden rounded-md bg-[#192233]">
        <div className="absolute inset-0">
          <DataView
            preview={asMode(full, mode) ?? full}
            large
            image={{ ...item.image, image_id: imageId }}
          />
        </div>
      </div>
    </section>
  );
}
