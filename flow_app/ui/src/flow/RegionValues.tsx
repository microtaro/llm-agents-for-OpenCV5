import { t } from "@/i18n";
import { useApi } from "@/lib/useApi";
import { displayNumber } from "./preview";
import { componentName } from "./ChannelChoice";
import type { LookingAt } from "@/lib/talk";

type OutputFrame = NonNullable<NonNullable<LookingAt["flow"]>["output_frame"]>;
type Stats = NonNullable<OutputFrame["region_values"]>[number];

export function RegionValues({
  stats,
  space,
  channel,
}: {
  stats: Stats;
  space?: string;
  channel?: number;
}) {
  return (
    <span className="flex flex-wrap gap-x-2 text-small tabular-nums" data-region-values>
      {stats.channels.map(({ min, max, mean }, i) => (
        <span key={i}>
          {(channel !== undefined || stats.channels.length > 1) && (
            <b>{componentName(space, channel ?? i)} </b>
          )}
          {min == null
            ? "—"
            : min === max
              ? t("region.flat", { value: displayNumber(min) })
              : t("region.range", {
                  lo: displayNumber(min),
                  hi: displayNumber(max),
                  mean: displayNumber(mean),
                })}
        </span>
      ))}
    </span>
  );
}

export function regionStatsUrl(src: string, box: number[]) {
  const [path, query] = src.split("?");
  const params = new URLSearchParams(query);
  params.set("view", "stats");
  for (const n of box) params.append("box", String(n));
  return path + "?" + params;
}

export function LatestRegion({
  src,
  space,
  channel,
  boxes,
  selected,
}: {
  src: string;
  space?: string;
  channel?: number;
  boxes: number[][];
  selected?: number | null;
}) {
  const index = selected ?? boxes.length - 1;
  const { data, previous, error } = useApi<Stats>(regionStatsUrl(src, boxes[index]));
  if (error) return <span>{t("region.unavailable")}</span>;
  if (previous || !data) return null;
  return (
    <span className="block text-muted-foreground">
      {boxes.length > 1 && t("region.latest", { n: index + 1 })}
      <RegionValues stats={data} space={space} channel={channel} />
    </span>
  );
}
