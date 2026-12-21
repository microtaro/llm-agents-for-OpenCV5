import { ImagePlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { ScanResult } from "@/api/types";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { useChooseImages, importError, type Selection } from "@/lib/imageIntake";
import { dropSelection } from "@/lib/importFiles";
import { leftOutBy } from "@/lib/pickNames";
import { skipText } from "@/lib/skips";

export function ImagePicker({
  label,
  welcome = false,
  detectArchive = false,
  onSelect,
  onBusy,
}: {
  label: string;
  welcome?: boolean;
  detectArchive?: boolean;
  onSelect: (selection: Selection) => Promise<void>;
  onBusy?: (busy: boolean) => void;
}) {
  const [over, setOver] = useState(false);
  const choose = useChooseImages(detectArchive);
  const [status, setStatus] = useState("");
  async function start(data?: DataTransfer) {
    if (status) return;
    onBusy?.(true);
    setStatus(t(data ? "quick.busy" : "picker.window.waiting"));
    try {
      const selection = data ? await dropSelection(data) : await choose();
      if (!selection) return;
      setStatus(t("quick.busy"));
      await onSelect(selection);
    } catch (e) {
      toast.error(importError(e));
    } finally {
      setStatus("");
      onBusy?.(false);
    }
  }
  return (
    <button
      type="button"
      className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-dashed px-3 text-left hover:bg-selected ${welcome ? "w-full flex-col justify-center py-8" : "grow py-2.5"} ${over ? "border-action bg-selected" : welcome ? "border-action bg-sheet" : "border-line bg-surface"}`}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void start(event.dataTransfer);
      }}
      disabled={!!status}
      onClick={() => void start()}
    >
      <span className="inline-flex items-center gap-2 font-semibold text-action">
        <ImagePlus size={welcome ? 30 : 20} />
        {label}
      </span>
      <span role="status" className="text-small text-muted-foreground">
        {status || t("quick.drop")}
      </span>
    </button>
  );
}

export function LocalPreview({
  scan,
  paths,
  left,
  setLeft,
}: {
  scan: ScanResult;
  paths: string[];
  left: Set<string>;
  setLeft: (left: Set<string>) => void;
}) {
  const [names, setNames] = useState("");
  const files = scan.files;
  const key = paths.length === 1 ? paths[0] : "";
  return (
    <div className="flex flex-col gap-1.5 text-body">
      <span className="truncate text-small" title={paths.join("\n")}>
        {key || t("picker.filesCount", { count: paths.length })}
      </span>
      <details>
        <summary className="cursor-pointer font-medium">
          {t("picker.taken", { count: files.length - left.size, total: scan.count })}
          {files.length > 0 && (
            <span className="ml-3 text-small text-action">{t("import.filter")}</span>
          )}
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="small" disabled={!left.size} onClick={() => setLeft(new Set())}>
              {t("picker.all")}
            </Button>
            <Button
              size="small"
              disabled={left.size === files.length}
              onClick={() => setLeft(new Set(files.map((f) => f.path)))}
            >
              {t("picker.none")}
            </Button>
          </div>
          {files.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <textarea
                rows={1}
                aria-label={t("picker.names")}
                placeholder={t("picker.names.example")}
                value={names}
                onChange={(e) => setNames(e.target.value)}
                className="min-w-64 flex-1 resize-y rounded-md border border-line bg-surface px-2 py-1 font-mono text-xs"
              />
              <Button
                size="small"
                disabled={!names.trim()}
                onClick={() => setLeft(leftOutBy(files, names) ?? left)}
              >
                {t("picker.names.choose")}
              </Button>
            </div>
          )}
          {files.length > 0 && (
            <ul
              aria-label={t("picker.files")}
              className="m-0 grid max-h-44 list-none grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 overflow-auto rounded-md border border-line bg-surface p-2"
            >
              {files.map((f) => (
                <li key={f.path}>
                  <label className="flex items-center gap-1.5 truncate" title={f.path}>
                    <input
                      type="checkbox"
                      checked={!left.has(f.path)}
                      onChange={(event) => {
                        const next = new Set(left);
                        if (event.target.checked) next.delete(f.path);
                        else next.add(f.path);
                        setLeft(next);
                      }}
                    />
                    <span className="truncate font-mono text-xs">
                      {key && f.path.startsWith(key) && f.path !== key
                        ? f.path.slice(key.length).replace(/^[/\\]/, "")
                        : f.name}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
      {scan.skipped.length > 0 && (

        <span className="text-failed">
          {t("picker.skipped", { count: scan.skipped.length })} {skipText(scan.skipped)}
        </span>
      )}
    </div>
  );
}
