import { ExampleFlows } from "./ExampleFlows";
import { FileImage, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { api, ApiError } from "@/api/client";
import type { Dataset, DatasetSummary, ScanResult, Written } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { errorText } from "@/lib/errorText";
import { go } from "@/lib/route";
import { queryClient } from "@/lib/useApi";
import { formats, imageSetName } from "@/lib/importFiles";
import {
  localPaths,
  useOpenImages,
  imageBody,
  createFromImages,
  type Selection,
} from "@/lib/imageIntake";
import { ImagePicker } from "./FolderPicker";

const inputStyle =
  "w-full rounded-md border border-line bg-surface px-3 py-2 text-body font-normal";

export function QuickStart({
  welcome,
  onRestore,
}: {
  welcome: boolean;
  onRestore: (written: Written) => void;
}) {
  const openImages = useOpenImages();
  async function start(selection: Selection) {
    if ("directory" in selection && selection.exported) {
      const { written } = await api<ScanResult>("/v1/local-images/scan", {
        body: { paths: [selection.directory] },
      });
      if (!written) throw new Error(t("library.import.mismatch.images"));
      onRestore(written);
      return;
    }
    const local = "directory" in selection;
    const paths = local ? localPaths(selection) : [];
    const files = local ? [] : selection.files;
    const name = local
      ? imageSetName(paths[0], selection.files.length > 0)
      : imageSetName(selection.folder ?? files[0].name, !selection.folder);
    if (!name) throw new Error(t("error.picker_missing_file"));
    openImages(await createFromImages(name, imageBody(files, paths), paths.length || files.length));
  }
  return (
    <>
      {welcome && (
        <div className="mb-5">
          <h2 className="text-2xl font-semibold">{t("quick.intro")}</h2>
          <p className="mt-1 text-muted-foreground">{t("quick.what")}</p>
        </div>
      )}
      <div
        className={
          welcome ? "flex flex-col items-center gap-2" : "flex flex-wrap items-center gap-3"
        }
      >
        <ImagePicker label={t("quick.start")} welcome={welcome} detectArchive onSelect={start} />
        {!welcome && <ExampleFlows />}
      </div>
      {welcome && (
        <div className="mt-6">
          <h2 className="text-lg font-semibold">{t("examples.open")}</h2>
          <ExampleFlows inline />
        </div>
      )}
    </>
  );
}

export function StartFromFiles({
  initial,
  onClose,
  source,
}: {
  initial: File[];
  onClose: () => void;
  source: {
    dataset: DatasetSummary;
    path: string;
    caption: string;
    fixed?: number;
    planFallback?: boolean;
  };
}) {
  const [files, setFiles] = useState(initial);
  const [name, setName] = useState("");
  const [generated, setGenerated] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; index?: number }>();
  const picker = useRef<HTMLInputElement>(null);
  const automatic = t("repeat.name", {
    name: Array.from(source.dataset.name).slice(0, 72).join(""),
  });
  function append(list: FileList | null) {
    if (!list || busy) return;
    if (!list.length) {
      setProblem({ message: t("quick.filesOnly") });
      return;
    }
    const more = [...list];
    setProblem(undefined);
    setFiles((before) => [...before, ...more]);
  }
  function remove(index: number) {
    setProblem(undefined);
    setFiles((before) => before.filter((_, n) => n !== index));
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    append(event.dataTransfer.files);
  }
  const ready = !!files.length && files.length <= 1000 && !busy;
  async function submit() {
    if (!ready) return;
    const data = new FormData();
    data.set("name", name.trim() || automatic);
    if (generated) {
      data.set("generated", "true");
      data.set("note", note.trim());
    }
    for (const file of files) data.append("files", file);
    setBusy(true);
    setProblem(undefined);
    try {
      const url = source.path;
      const made = await api<Pick<Dataset, "id" | "image_count"> & { write_id?: number }>(url, {
        body: data,
      });
      void queryClient.invalidateQueries({ queryKey: ["v1", "datasets"], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["v1", "library"] });
      if (made.image_count !== files.length)
        toast(t("quick.duplicates", { count: made.image_count }));
      if (made.write_id) {
        let result: string | undefined;
        try {
          const run = await api<{ id: string }>(`/v1/datasets/${made.id}/flow/runs`, {
            body: { expected_write: made.write_id },
          });
          result = run.id;
        } catch (error) {
          toast.error(t("repeat.failed", { reason: errorText(error) }));
        }
        void queryClient.invalidateQueries({ queryKey: ["v1", "library"] });
        onClose();
        go({
          screen: "flow",
          datasetId: made.id,
          shown: null,
          imageId: null,
          result,
          against: result ? "" : undefined,
        });
        return;
      }
      onClose();
      go({ screen: "flow", datasetId: made.id, shown: null, imageId: null });
    } catch (e) {
      const position = e instanceof ApiError ? e.details.position : null;
      setProblem({
        message: errorText(e),
        index: typeof position === "number" ? position - 1 : undefined,
      });
      setBusy(false);
    }
  }
  const bad = problem?.index;
  return (
    <Dialog
      open
      title={t("repeat.title")}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-3">
          <span className="mr-auto text-small text-muted-foreground">{t("repeat.next")}</span>
          <Button disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={!ready} onClick={() => void submit()}>
            {busy ? t("repeat.busy") : t("repeat.open")}
          </Button>
        </div>
      }
    >
      <fieldset
        disabled={busy}
        className="m-0 flex min-w-0 flex-col gap-4 border-0 px-5 py-4 text-body"
        onDragOver={(e) => e.preventDefault()}
        onDrop={drop}
      >
        <div className="flex flex-col gap-1">
          <b className="break-words">
            #{source.dataset.number} {source.dataset.name}
          </b>
          <span className="text-small text-muted-foreground">{source.caption}</span>
          <p className="my-1">{t("repeat.hint")}</p>
          {!!source.fixed && (
            <span className="text-small text-action">{t("repeat.fixed", { n: source.fixed })}</span>
          )}
          {source.planFallback && (
            <span className="text-small text-processing-ink">{t("repeat.noPlan")}</span>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <input
            hidden
            type="file"
            accept={formats}
            multiple
            ref={picker}
            onChange={(event) => {
              append(event.currentTarget.files);
              event.currentTarget.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => picker.current?.click()}
            className="flex flex-wrap items-center justify-center gap-2 rounded-md border border-dashed border-action bg-surface px-3 py-3 text-action hover:bg-selected"
          >
            <ImagePlus size={19} />
            {files.length ? t("quick.more", { count: files.length }) : t("quick.browse")}
            <span className="text-small text-muted-foreground">PNG · JPEG · BMP · PNM</span>
          </button>
          {files.length > 1000 && (
            <span role="alert" className="text-failed">
              {t("quick.limit")}
            </span>
          )}
          {problem && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-x-2 text-failed [overflow-wrap:anywhere]"
            >
              {bad !== undefined && <b>{files[bad]?.name}</b>}
              {problem.message}
              {bad !== undefined && (
                <Button variant="link" onClick={() => remove(bad)}>
                  {t("quick.omit")}
                </Button>
              )}
            </div>
          )}
          {!!files.length && <UploadPreview files={files} bad={bad} remove={remove} />}
        </div>
        <label className="flex flex-col gap-1">
          {t("quick.name")}
          <input
            maxLength={100}
            className={inputStyle}
            value={name}
            placeholder={automatic}
            onChange={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={generated}
            onChange={(e) => setGenerated(e.currentTarget.checked)}
          />
          {t("quick.generated")}
        </label>
        {generated && (
          <input
            className={inputStyle}
            value={note}
            maxLength={1024}
            placeholder={t("quick.how")}
            aria-label={t("quick.how")}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
        )}
      </fieldset>
    </Dialog>
  );
}

function LocalPicture({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const local = URL.createObjectURL(file);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [file]);
  return url ? (
    <img
      src={url}
      loading="lazy"
      alt=""
      className="h-10 w-12 rounded bg-sheet object-contain"
      onError={() => setUrl("")}
    />
  ) : (
    <FileImage className="h-10 w-12 p-2 text-muted-foreground" />
  );
}

export function UploadPreview({
  files,
  bad,
  remove,
}: {
  files: File[];
  bad?: number;
  remove: (index: number) => void;
}) {
  return (
    <ul className="m-0 grid max-h-44 list-none grid-cols-2 gap-1 overflow-y-auto p-0 max-[480px]:grid-cols-1">
      {files.map((file, i) => (
        <li
          className={`flex items-center gap-2 rounded-md p-1 ${bad === i ? "border border-failed" : "bg-surface"}`}
          key={i}
        >
          <LocalPicture file={file} />
          <span className="flex-1 truncate text-small" title={file.name}>
            {file.name}
          </span>
          <button
            className="shrink-0 rounded p-1 hover:bg-hover"
            type="button"
            aria-label={t("quick.remove", { name: file.name })}
            onClick={() => remove(i)}
          >
            <X size={15} />
          </button>
        </li>
      ))}
    </ul>
  );
}
