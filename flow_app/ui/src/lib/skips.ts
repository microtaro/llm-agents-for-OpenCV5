import { t } from "@/i18n";

export function skipText(skipped: { reason: string }[]): string {
  const counts = new Map<string, number>();
  for (const s of skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  return [...counts]
    .map(([reason, count]) => t("picker.reason", { reason: t(`skip.${reason}`), count }))
    .join(" · ");
}
