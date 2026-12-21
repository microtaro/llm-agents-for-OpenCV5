import { t } from "@/i18n";

export function Stopped({ title }: { title: string }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-stopped"
      className="fixed inset-0 z-50 flex items-center justify-center bg-table p-6"
    >
      <div className="flex max-w-md flex-col gap-2 rounded-md border border-line bg-sheet p-6">
        <strong id="app-stopped" className="text-lg">
          {title}
        </strong>
        <p className="m-0 text-muted-foreground">{t("quit.again")}</p>
      </div>
    </div>
  );
}
