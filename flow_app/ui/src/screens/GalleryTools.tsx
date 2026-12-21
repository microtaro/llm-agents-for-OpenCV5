import type { ReactNode } from "react";
import type { GalleryItem, StageName } from "@/api/types";
import { t } from "@/i18n";
import { groupCounts } from "@/lib/filters";

export function GalleryTools({
  stage,
  items,
  filter,
  onFilter,
  targets,
  targetsOnly = false,
}: {
  stage: StageName;
  items: GalleryItem[];
  filter: string | null;
  onFilter: (group: string | null) => void;

  targets?: ReactNode;

  targetsOnly?: boolean;
}) {
  const groups = stage === "instruction" ? [] : groupCounts(items, stage);
  const chip = (on: boolean) =>

    `cursor-pointer rounded-md border px-2.5 py-0.5 text-body ${on ? "border-ink bg-selected font-semibold text-ink" : "border-line bg-surface text-ink"}`;

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-sheet px-5 py-2">
        {targets}
        {!targetsOnly && groups.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={t("filter.title")}
          >
            <span className="text-body text-muted-foreground">{t("filter.title")}</span>
            <button
              type="button"
              aria-pressed={filter === null}
              className={chip(filter === null)}
              onClick={() => onFilter(null)}
            >
              {t("filter.all")} {items.length}
            </button>
            {groups.map(([group, count]) => (
              <button
                key={group}
                type="button"
                aria-pressed={filter === group}
                className={chip(filter === group)}
                onClick={() => onFilter(group)}
              >
                {t(`filter.${group}`)} {count}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
