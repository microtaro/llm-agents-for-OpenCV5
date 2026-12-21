import { Settings } from "lucide-react";
import { t } from "@/i18n";

export function SettingsButton() {
  return (
    <a
      href="#/settings"
      aria-label={t("settings.title")}
      title={t("settings.title")}
      className="inline-flex size-8 items-center justify-center rounded-md border border-line bg-surface text-ink no-underline hover:bg-hover"
    >
      <Settings className="size-4" aria-hidden />
    </a>
  );
}
