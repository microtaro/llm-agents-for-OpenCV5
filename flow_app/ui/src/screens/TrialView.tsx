import type { GalleryPage } from "@/api/types";
import { ReferenceChoice } from "@/components/ReferenceChoice";
import { t } from "@/i18n";
import { type PlanRef, planQuery } from "@/lib/route";
import { versionOf } from "@/lib/runChoice";
import { useApi } from "@/lib/useApi";
import { ImageSet } from "./ImageSet";

export function TrialView({
  datasetId,
  runId,
  imageIds,
  plan = null,
  title,
}: {
  datasetId: string;

  runId: string | null;

  imageIds: string[];

  plan?: PlanRef | null;

  title?: string;
}) {
  const by = planQuery(plan);
  const page = useApi<GalleryPage>(
    `/v1/datasets/${datasetId}/gallery?${runId ? `view=run&record_id=${runId}` : `view=production${by ? `&${by}` : ""}`}`,
  );
  const only = new Set(imageIds);
  const items = (page.data?.items ?? []).filter((i) =>
    runId
      ? i.badge.record_id === runId && (only.size === 0 || only.has(i.image.id))
      : only.has(i.image.id),
  );
  const done = items.filter((i) => i.badge.succeeded);
  const missing = runId ? (page.data?.missing_labels ?? []) : [];

  const ran = items[0]?.badge;
  const named = runId
    ? t("trial.record", {
        run: ran?.record_number ?? "",
        version: ran?.record_revision == null ? "" : versionOf(ran.record_revision),
        count: items.length,
      })
    : t("trial.images", { count: items.length });
  return (
    <ImageSet
      datasetId={datasetId}
      items={items}
      view={runId ? "run" : "production"}

      stepWithin
      colors={page.data?.label_colors ?? {}}

      plan={
        runId
          ? items[0]?.badge.record_revision
            ? { revision: items[0].badge.record_revision }
            : null
          : plan
      }
      title={title || named}
      note={runId ? t("trial.done", { done: done.length, total: items.length }) : undefined}
      warning={
        missing.length ? t("trial.missing", { labels: missing.join(t("tree.join")) }) : undefined
      }
      cardAction={(item) =>
        runId && item.badge.result_id && item.badge.succeeded ? (
          <ReferenceChoice
            datasetId={datasetId}
            imageId={item.image.id}
            resultId={item.badge.result_id}
          />
        ) : null
      }
    />
  );
}
