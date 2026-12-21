import { t } from "@/i18n";
import { displayNumber } from "./preview";

export interface Extent {
  min?: number | null;
  max?: number | null;
}
export function sharedLimit(values: (Extent | undefined)[]) {
  let peak = 0;
  let measured = false;
  for (const entry of values) {
    if (!entry) continue;
    measured = true;
    for (const v of [entry.min, entry.max]) {
      if (v != null && Number.isFinite(v)) peak = Math.max(peak, Math.abs(v));
    }
  }
  return measured ? peak || 1 : undefined;
}

export const signedQuery = (limit?: number) =>
  limit ? "&signed_limit=" + encodeURIComponent(limit) : "";
export function SignedScale({
  limit,
  compact = false,
  info,
}: {
  limit: number;
  compact?: boolean;
  info?: string;
}) {
  const direction =
    info === "movement_x"
      ? [t("signed.left"), t("signed.right")]
      : info === "movement_y"
        ? [t("signed.up"), t("signed.down")]
        : undefined;
  const value = displayNumber(limit);
  return (
    <span
      title={t("signed.hint")}
      data-signed-limit={limit}
      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-small tabular-nums"
    >
      {direction ? "px" : !compact && t("signed.scale")}
      <span className="inline-flex items-center gap-1">
        <span className="size-2.5 rounded-sm bg-[#ff9d40]" />
        {direction?.[0]}−{value}
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="size-2.5 rounded-sm bg-[#23303f] ring-1 ring-gray-400" />0
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="size-2.5 rounded-sm bg-[#46f5cc]" />
        {direction?.[1]}+{value}
      </span>
    </span>
  );
}
