import { toast } from "sonner";
import { api, ApiError } from "@/api/client";
import type { Dataset, PickedFolder } from "@/api/types";
import { t } from "@/i18n";
import { errorText } from "./errorText";
import { go } from "./route";
import { skipText } from "./skips";
import { queryClient } from "./useApi";
import { enterToTalk, useLastFolder, useSideLayout } from "./viewState";
import type { Upload } from "./importFiles";

export type Selection = Upload | PickedFolder;

export function importError(reason: unknown) {
  if (reason instanceof ApiError && reason.code === "nothing_imported") {
    const skipped = (reason.details?.skipped ?? []) as { reason: string }[];
    return skipped.length ? t("create.nothing", { why: skipText(skipped) }) : t("import.empty");
  }
  return errorText(reason);
}

export function useChooseImages(detectArchive = false) {
  const [lastFolder, setLastFolder] = useLastFolder();
  return async () => {
    const result = await api<PickedFolder>("/v1/local-images/select", {
      body: {
        detect_archive: detectArchive,
        directory: lastFolder,
        title: t("picker.window.title"),
        whole_folder: t("picker.window.whole"),
      },
    });
    if (result.cancelled) return null;
    setLastFolder(result.directory);
    return result;
  };
}

export function localPaths(selection: PickedFolder) {
  return selection.files.length ? selection.files : [selection.directory];
}

export function useOpenImages() {
  const [, setLayout] = useSideLayout();
  return (datasetId?: string) => {
    void queryClient.invalidateQueries();
    if (datasetId) {
      setLayout({ folded: false });
      enterToTalk(datasetId);
      go({ screen: "flow", datasetId, shown: null, imageId: null });
    }
  };
}

export function imageBody(files: File[], paths: string[], generated = false, note = "") {
  if (!files.length)
    return { paths, origin: generated ? { kind: "generated", how: { note: note.trim() } } : null };
  const data = new FormData();
  if (generated) {
    data.set("generated", "true");
    data.set("note", note.trim());
  }
  for (const file of files) data.append("files", file);
  return data;
}

export async function createFromImages(
  name: string,
  body: ReturnType<typeof imageBody>,
  count: number,
) {
  let made: Dataset & { skipped?: { reason: string }[] };
  if (body instanceof FormData) {
    body.set("name", name);
    made = await api("/v1/datasets/from-images", { body });
  } else made = await api("/v1/datasets", { body: { ...body, name } });
  if (made.skipped?.length)
    toast.warning(t("create.skipped", { count: made.skipped.length, why: skipText(made.skipped) }));
  else if (made.image_count < count) toast(t("quick.duplicates", { count: made.image_count }));
  return made.id;
}
