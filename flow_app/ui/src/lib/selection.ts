import type { GalleryItem } from "@/api/types";
import { t } from "@/i18n";

export type Purpose = "annotate";

export function annotated(item: GalleryItem): boolean {
  return Boolean(item.badge.succeeded);
}

export function ringLabel(item: GalleryItem): string {
  const name = item.image.name;
  if (!annotated(item)) return t("select.one", { name });
  return t(item.badge.other ? "select.again.other" : "select.again", { name });
}

export function budgetWords(perImage: unknown, images: number): { budget: string; total: string } {
  const value = Number(perImage);
  if (perImage === null || perImage === undefined || perImage === "" || !Number.isFinite(value))
    return { budget: "—", total: "—" };
  return { budget: value.toFixed(2), total: (value * images).toFixed(2) };
}

export interface Narrowing {
  state?: string | null;
  found?: boolean;
  targets?: boolean;
}

export function shownWhich(count: number, by: Narrowing, datasets = false): string {
  if (datasets)
    return t(by.found ? "select.which.datasets.found" : "select.which.datasets.whole", { count });
  const ways = [Boolean(by.state), Boolean(by.found), Boolean(by.targets)];
  if (ways.filter(Boolean).length > 1 || by.targets) return t("select.which.shown", { count });
  if (by.state) return t("select.which.state", { count, name: t(`filter.${by.state}`) });
  if (by.found) return t("select.which.found", { count });
  return t("select.which.whole", { count });
}
