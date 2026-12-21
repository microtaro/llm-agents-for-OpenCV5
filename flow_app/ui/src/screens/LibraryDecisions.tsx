import type { DatasetSummary, Written } from "@/api/types";
import { importAction } from "@/lib/library";
import { ChooseLine, DecideLine } from "@/components/ChooseLine";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import type { LibraryScreen } from "@/lib/viewState";
import { useState } from "react";
import { DeleteDialog } from "./DatasetDialogs";
import { ExportDialog } from "./LibraryExport";
import { QuickStart } from "./QuickStart";
import { ImportDialog, RestoreDialog } from "./LibraryImport";

type Open = LibraryScreen | Written | null;

export function LibrarySelectionBar({
  welcome,
  screen,
  chosen,
  onClear,
  shown,
  found,
  onChosen,
}: {
  welcome: boolean;
  screen: LibraryScreen;
  chosen: DatasetSummary[];
  onClear: () => void;

  shown: string[];

  found: boolean;
  onChosen: (ids: string[]) => void;
}) {
  const action = importAction(chosen.length);
  const [open, setOpen] = useState<Open>(null);
  return (
    <div
      role="region"
      aria-label={t("library.chosen.label")}
      className={
        welcome
          ? "mx-auto w-full max-w-5xl py-3 text-body"
          : "sticky top-0 z-20 flex flex-col gap-1.5 border-b-2 border-ink bg-sheet px-5 py-2 text-body max-[720px]:static max-[720px]:px-2"
      }
    >
      {screen === "import" && action === "new" ? (
        <QuickStart welcome={welcome} onRestore={setOpen} />
      ) : (
        <>
          { }
          <ChooseLine
            who={
              chosen.length
                ? t("library.chosen.count", { count: chosen.length })
                : t("library.chosen.none")
            }
            hint={!chosen.length}
            by={{ found }}
            datasets
            shown={shown}
            chosen={chosen.map((d) => d.id)}
            onChosen={onChosen}
            onClear={onClear}
          />
          <DecideLine name={screen === "export" ? t("library.screen.export") : undefined}>
            {screen === "import" && action !== "new" && (
              <Button size="small" variant="primary" onClick={() => setOpen("import")}>
                {t(`import.${action}`)}…
              </Button>
            )}
            {screen === "delete" && (
              <Button
                size="small"
                variant="destructive"
                disabled={!chosen.length}
                title={chosen.length ? undefined : t("library.why.some")}
                onClick={() => setOpen("delete")}
              >
                {t("library.delete")}…
              </Button>
            )}
            {screen === "export" && (
              <>
                <Button
                  size="small"
                  variant="primary"
                  disabled={!chosen.length}
                  title={chosen.length ? undefined : t("library.why.some")}
                  onClick={() => setOpen("export")}
                >
                  {t("library.export")}…
                </Button>
                <span className="text-muted-foreground">{t("library.export.hint")}</span>
              </>
            )}
          </DecideLine>
        </>
      )}
      {open === "import" && action !== "new" && (
        <ImportDialog datasets={chosen} onClose={() => setOpen(null)} />
      )}
      {open && typeof open === "object" && (
        <RestoreDialog written={open} onClose={() => setOpen(null)} />
      )}
      <ExportDialog open={open === "export"} datasets={chosen} onClose={() => setOpen(null)} />
      <DeleteDialog
        datasets={open === "delete" ? chosen : []}
        onClose={() => setOpen(null)}
        onDeleted={() => (setOpen(null), onClear())}
      />
    </div>
  );
}
