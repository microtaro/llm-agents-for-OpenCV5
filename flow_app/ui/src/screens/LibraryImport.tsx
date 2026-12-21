import { useState } from "react";
import { toast } from "sonner";
import { api, ApiError } from "@/api/client";
import type { Dataset, DatasetSummary, ScanResult, Written } from "@/api/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { errorText } from "@/lib/errorText";
import {
  imageBody,
  importError,
  localPaths,
  useOpenImages,
  type Selection,
} from "@/lib/imageIntake";
import { skipText } from "@/lib/skips";
import { ImagePicker, LocalPreview } from "./FolderPicker";
import { UploadPreview } from "./QuickStart";

type Preview = { paths: string[]; scan: ScanResult } | { files: File[] };
const input = "rounded-md border border-line bg-surface px-2 py-1.5 text-body min-w-0";

export function ImportDialog({
  datasets,
  onClose,
}: {
  datasets: DatasetSummary[];
  onClose: () => void;
}) {
  const openImages = useOpenImages();
  const one = datasets.length === 1 ? datasets[0] : null;
  const [copy, setCopy] = useState(false);
  const from = !one || copy;
  const [preview, setPreview] = useState<Preview>();
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [choosing, setChoosing] = useState(false);
  const [name, setName] = useState<string>();
  const [generated, setGenerated] = useState(false);
  const [note, setNote] = useState("");
  const [instruction, setInstruction] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; index?: number }>();
  const files = preview && "files" in preview ? preview.files : [];
  const local = preview && "scan" in preview ? preview : undefined;
  const count = local ? local.scan.count - left.size : files.length;
  const automatic = Array.from(
    one ? t("dataset.copy.name", { name: one.name }) : datasets.map((d) => d.name).join(" + "),
  )
    .slice(0, 100)
    .join("");
  const title = name?.trim() || automatic;
  const ready = !busy && !choosing && (from ? !!title : count > 0);
  async function select(selection: Selection) {
    if ("directory" in selection) {
      const paths = localPaths(selection);
      const scan = await api<ScanResult>("/v1/local-images/scan", { body: { paths } });
      if (scan.written) throw new Error(t("import.restoreSelected"));
      if (!scan.count) throw new Error(t("import.empty"));
      setPreview({ paths, scan });
    } else {
      setPreview({ files: selection.files });
    }
    setLeft(new Set());
    setProblem(undefined);
  }
  async function take() {
    if (!ready) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const paths = !local
        ? []
        : left.size
          ? local.scan.files.filter((f) => !left.has(f.path)).map((f) => f.path)
          : local.paths;
      const body = imageBody(files, paths, generated, note);
      let target = one?.id;
      if (from) {
        const made = await api<Dataset>("/v1/datasets/from", {
          body: {
            name: title,
            dataset_ids: datasets.map((d) => d.id),
            instruction: !!one && instruction,
          },
        });
        target = made.id;
      }
      if (count) {
        try {
          const done = await api<{
            added: string[];
            already: string[];
            skipped?: { reason: string }[];
          }>(`/v1/datasets/${target}/images/${files.length ? "upload" : "import"}`, {
            body,
          });
          toast.success(t("add.done", { added: done.added.length, already: done.already.length }));
          if (done.skipped?.length)
            toast.warning(
              t("create.skipped", { count: done.skipped.length, why: skipText(done.skipped) }),
            );
        } catch (reason) {

          if (!from) throw reason;
          toast.error(t("import.partial", { why: errorText(reason) }));
        }
      }
      onClose();
      openImages(from ? target : undefined);
    } catch (reason) {
      const position = reason instanceof ApiError ? reason.details?.position : null;
      setProblem({
        message: importError(reason),
        index: typeof position === "number" ? position - 1 : undefined,
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      title={t(one ? "import.edit" : "import.combine")}
      onOpenChange={(next) => {
        if (!next && !busy && !choosing) onClose();
      }}
      footer={
        <>
          <Button disabled={busy || choosing} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={!ready} onClick={() => void take()}>
            {busy ? t("quick.busy") : t(from ? "import.create" : "import.add")}
          </Button>
        </>
      }
    >
      <fieldset
        disabled={busy || choosing}
        className="m-0 flex min-w-0 flex-col gap-4 border-0 px-5 py-4 text-body"
      >
        {one ? (
          <select
            className={input}
            aria-label={t("library.import.what")}
            value={copy ? "from" : "add"}
            onChange={(e) => setCopy(e.target.value === "from")}
          >
            <option value="add">{t("import.into", { name: one.name })}</option>
            <option value="from">{t("import.copy", { name: one.name })}</option>
          </select>
        ) : (
          <span>{t("library.import.from.many", { count: datasets.length })}</span>
        )}
        {one && from && one.latest_revision && (
          <label>
            <input
              type="checkbox"
              checked={instruction}
              onChange={(e) => setInstruction(e.target.checked)}
            />{" "}
            {t("dataset.copy.instruction")}
          </label>
        )}
        {one && !from && (one.tasks?.length ?? 0) > 1 && (
          <span>{t("task.shared", { count: one.tasks!.length })}</span>
        )}
        {from && (
          <label className="flex items-center gap-2">
            {t("create.name")}
            <input
              className={input + " flex-1"}
              maxLength={100}
              value={name ?? automatic}
              placeholder={automatic}
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </label>
        )}
        {preview ? (
          <>
            {local ? (
              <LocalPreview {...local} left={left} setLeft={setLeft} />
            ) : (
              <UploadPreview
                files={files}
                bad={problem?.index}
                remove={(i) => {
                  setPreview(
                    files.length === 1 ? undefined : { files: files.filter((_, n) => n !== i) },
                  );
                  setProblem(undefined);
                }}
              />
            )}
            <Button
              variant="link"
              onClick={() => {
                setPreview(undefined);
                setProblem(undefined);
              }}
            >
              {t("import.reset")}
            </Button>
            <details className="text-small">
              <summary className="cursor-pointer text-muted-foreground">
                {t("picker.origin")}
              </summary>
              <label className="my-2 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={generated}
                  onChange={(e) => setGenerated(e.currentTarget.checked)}
                />
                {t("quick.generated")}
              </label>
              {generated && (
                <input
                  className={input + " w-full"}
                  maxLength={1024}
                  value={note}
                  placeholder={t("quick.how")}
                  aria-label={t("quick.how")}
                  onChange={(e) => setNote(e.currentTarget.value)}
                />
              )}
            </details>
          </>
        ) : (
          <ImagePicker
            label={t(from ? "import.extra" : "import.choose")}
            onSelect={select}
            onBusy={setChoosing}
          />
        )}
        {problem && (
          <p className="m-0 text-failed" role="alert">
            {problem.message}
          </p>
        )}
      </fieldset>
    </Dialog>
  );
}

export function RestoreDialog({ written, onClose }: { written: Written; onClose: () => void }) {
  const openImages = useOpenImages();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function restore() {
    setBusy(true);
    setProblem("");
    try {
      const done = await api<{ datasets: { id: string }[] }>("/v1/library/import", {
        body: { path: written.path },
      });
      toast.success(t("library.import.done", { count: done.datasets.length }));
      onClose();
      openImages(done.datasets.length === 1 ? done.datasets[0].id : undefined);
    } catch (reason) {
      setProblem(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      title={t("library.import.written.list")}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void restore()}>
            {t(busy ? "quick.busy" : "import.recover")}
          </Button>
        </>
      }
    >
      <div className="px-5 py-4 text-body">
        <ul className="m-0 flex flex-col gap-0.5 pl-5">
          {written.datasets.map((d) => (
            <li key={d.folder}>
              <b>{d.name}</b>{" "}
              <span className="text-muted-foreground">
                {t("library.import.written.item", {
                  purpose: d.purpose || t("task.unset"),
                  images: d.images,
                  plan: d.revision
                    ? t("library.import.written.plan", { revision: d.revision })
                    : t("library.import.written.noPlan"),
                  records: d.records,
                })}
              </span>
            </li>
          ))}
        </ul>
        {problem && (
          <p className="text-failed" role="alert">
            {problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}
