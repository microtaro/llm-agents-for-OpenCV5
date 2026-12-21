import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { currentLang, t } from "@/i18n";

export function PythonExport({
  base,
  path,
  fromRun = false,
  trial = false,
  refs = 0,
}: {
  base: string;
  path: string;
  fromRun?: boolean;
  trial?: boolean;
  refs?: number;
}) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const response = await fetch(base + path, {
        headers: { "X-Actor": "ui", "Accept-Language": currentLang() },
      });
      if (!response.ok) {
        const info = await response.json().catch(() => null);
        throw new Error(info?.error?.message ?? t("out.downloadFailed"));
      }
      const file = await response.blob();
      if (file.type !== "application/zip") throw new Error(t("out.downloadFailed"));
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download =
        response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ??
        "pipeline.zip";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      toast.success(t(fromRun ? "out.exportedRun" : "out.downloaded"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void download()}
      disabled={busy}
      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-sheet px-2.5 py-1 text-body hover:border-action disabled:opacity-50"
      title={t("out.exportHint")}
    >
      <Download size={14} />
      {t(busy ? "out.preparing" : trial ? "out.exportTrial" : "out.export")}
      {refs > 0 && (
        <span className="text-tiny text-muted-foreground">{t("out.refs", { n: refs })}</span>
      )}
    </button>
  );
}
