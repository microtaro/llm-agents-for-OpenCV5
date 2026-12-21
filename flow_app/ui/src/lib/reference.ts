import { api } from "@/api/client";
import { invalidate } from "./useApi";

export async function chooseReference(
  datasetId: string,
  imageId: string,
  resultId: string | null,
): Promise<void> {
  const path = `/v1/datasets/${datasetId}/images/${imageId}/reference`;
  await api(
    path,
    resultId ? { method: "PUT", body: { result_id: resultId, note: "" } } : { method: "DELETE" },
  );
  invalidate(datasetId);
}
