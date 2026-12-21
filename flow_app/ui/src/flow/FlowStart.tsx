import { PictureZoom } from "@/components/PictureZoom";
import { imageUrl } from "@/api/client";
import type { Dataset } from "@/api/types";
import { t } from "@/i18n";
import { FlowResearch } from "./FlowResearch";
import { useOpenTalk } from "@/screens/AgentShell";

export function FlowStart({ dataset, picked }: { dataset: Dataset; picked: string | null }) {
  const talk = useOpenTalk();
  const sample = dataset.images.find((i) => i.image_id === picked) ?? dataset.images[0];
  return (
    <div className="absolute inset-0 flex flex-col gap-2 overflow-auto bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-small">
        <button type="button" onClick={talk} className="text-left text-action hover:underline">
          {t(sample ? "task.ask" : "logic.add")}
        </button>
        <FlowResearch datasetId={dataset.id} />
      </div>
      {sample && (
        <figure className="m-0 flex min-h-40 flex-1 flex-col gap-1">
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-md bg-[#192233] [&_.review-enlarge]:absolute [&_.review-enlarge]:inset-0 [&_.review-enlarge]:w-full! [&_.review-enlarge]:h-full [&_.review-enlarge>span]:h-full">
            <PictureZoom key={sample.image_id} title={sample.name}>
              <img
                src={imageUrl(sample.image_id)}
                alt={sample.name}
                className="h-full w-full object-contain"
              />
            </PictureZoom>
          </div>
          <figcaption className="truncate text-small text-muted-foreground">
            {sample.name}
          </figcaption>
        </figure>
      )}
    </div>
  );
}
