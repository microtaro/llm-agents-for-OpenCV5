import { t } from "@/i18n";

export const components = {
  bgr: ["blue", "green", "red"],
  rgb: ["red", "green", "blue"],
  bgra: ["blue", "green", "red", "alpha"],
  rgba: ["red", "green", "blue", "alpha"],
  hsv: ["hue", "saturation", "value"],
  hls: ["hue", "lightness", "saturation"],
  hsv_full: ["hue", "saturation", "value"],
  hls_full: ["hue", "lightness", "saturation"],
  lab: ["L*", "a*", "b*"],
  luv: ["L*", "u*", "v*"],
  xyz: ["X", "Y", "Z"],
  ycrcb: ["Y", "Cr", "Cb"],
  yuv: ["Y", "U", "V"],
} as const;

export function colorChannels(space?: string) {
  return space && Object.hasOwn(components, space)
    ? components[space as keyof typeof components]
    : undefined;
}
export type Planes = [string, number][];
export function componentName(space: string | undefined, index: number, planes?: Planes) {
  const [model, i] = planes?.[index] ?? [space, index];
  const key = colorChannels(model)?.[i];
  if (!key) return t("channels.index", { n: index + 1 });
  return key.length <= 2 ? key : t(`bounds.${key}`);
}

export function colorQuery(space?: string, channel?: number) {
  if (channel !== undefined) return "&channel=" + channel;
  if (!space || space === "bgr" || space === "bgra" || !colorChannels(space)) return "";
  return "&space=" + encodeURIComponent(space);
}

export type Raster = { shape?: number[]; color_space?: string; planes?: Planes };
export function channelModel(a?: Raster, b?: Raster) {
  const count = b?.shape?.[2];
  if (!count || ![2, 3, 4].includes(count) || b?.shape?.length !== 3) return;

  if (
    a?.shape &&
    (a.shape[2] !== count ||
      a.color_space !== b.color_space ||
      JSON.stringify(a.planes) !== JSON.stringify(b.planes))
  )
    return;
  const space = colorChannels(b.color_space)?.length === count ? b.color_space : undefined;
  return { count, space, planes: b.planes };
}

export function ChannelChoice({
  model,
  value,
  onSelect,
}: {
  model: NonNullable<ReturnType<typeof channelModel>>;
  value?: number;
  onSelect: (channel?: number) => void;
}) {
  const { count, space } = model;
  return (
    <div
      role="group"
      className="flex max-w-full flex-wrap items-center gap-1 text-small"
      aria-label={t("channels.view")}
    >
      {Array.from({ length: count + 1 }, (_, i) => {
        if (!i && count === 2) return null;
        const index = i ? i - 1 : undefined;
        const label =
          index === undefined
            ? space
              ? t("channels.all", { space: space.toUpperCase() })
              : t("channels.generic")
            : componentName(space, index, model.planes);
        return (
          <button
            type="button"
            key={i}
            data-channel={index ?? "all"}
            onClick={() => onSelect(index)}
            aria-pressed={value === index}
            title={
              index !== undefined
                ? t("channels.one")
                : !space
                  ? t("channels.raw")
                  : colorQuery(space)
                    ? t("channels.tip")
                    : label
            }
            className={
              "rounded-md border px-2 py-1 font-medium " +
              (index === value
                ? "border-action bg-selected text-action"
                : "border-line bg-sheet hover:bg-surface")
            }
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
