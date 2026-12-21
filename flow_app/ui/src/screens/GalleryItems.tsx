import type { GalleryItem, StageName, View } from "@/api/types";
import { annotated, type Purpose, ringLabel } from "@/lib/selection";
import type { PlanRef } from "@/lib/route";
import { toggled } from "@/lib/viewState";
import { ImageSet, type Ring } from "./ImageSet";

export function GalleryItems({
  datasetId,
  stage,
  view,
  recordId,
  plan,
  eyePlan,
  title,
  table,
  items,
  adopting,
  colors,
  highlight,
  targets,
  tagOf,
  going,
  choosing,
  picks,
  onPicks,
  touched,
  purpose = "annotate",
}: {
  datasetId: string;
  stage: StageName;
  view: View;
  recordId: string | null;

  plan: PlanRef | null;

  eyePlan: PlanRef | null;
  title: string;

  table: boolean;
  items: GalleryItem[];

  adopting: boolean;
  colors: Record<string, string>;
  highlight: string[];

  targets: string[];
  tagOf: (imageId: string) => string | undefined;
  going: Map<string, string>;
  choosing: boolean;
  picks: string[];
  onPicks: (ids: string[]) => void;
  touched: string[];

  purpose?: Purpose;
}) {

  const ringOf = (item: GalleryItem): Ring | null => {
    if (!choosing) return null;
    const annotating = adopting && purpose === "annotate";

    const done = annotating && annotated(item);
    return {
      on: picks.includes(item.image.id),
      done,
      label: ringLabel(item),
      set: (on: boolean) => onPicks(toggled(picks, item.image.id, on)),
    };
  };
  return (
    <ImageSet
      datasetId={datasetId}
      items={items}
      view={view}
      colors={colors}
      plan={plan}
      eyePlan={eyePlan}
      title={title}
      stage={stage}
      recordId={recordId}
      table={table}
      picking={choosing ? { use: false, ringOf } : undefined}
      marks={(item) => ({
        highlighted: highlight.includes(item.image.id) || targets.includes(item.image.id),
        tag: tagOf(item.image.id),
        going: going.get(item.image.id),
        targeted: touched.includes(item.image.id),
      })}
    />
  );
}
