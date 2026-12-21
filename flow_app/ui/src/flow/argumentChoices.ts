import type { ArgGroup } from "./ArgRows";
import { componentName, colorChannels } from "./ChannelChoice";
import { t } from "@/i18n";

export interface ArgumentChoices {
  values: number[];
  accepts: (n: number) => boolean;
  hint: string;
  label?: (n: number) => string;
  stride?: number;

  closed?: boolean;
  decimal?: boolean;
}

export function choicesFor(group: ArgGroup, arg: string): ArgumentChoices | undefined {
  if (group.input) {
    const { integer, low, high, dtype } = group.input;
    const accepts = (n: number) =>
      Number.isFinite(n) &&
      (!integer || Number.isInteger(n)) &&
      (low == null || n >= low) &&
      (high == null || n <= high);
    const bounds =
      low != null && high != null && high >= low && Math.max(Math.abs(low), Math.abs(high)) <= 1e6;
    const hint = [
      dtype,
      integer ? t("constant.integer") : "",
      low != null && high != null ? low + " – " + high : "",
    ]
      .filter(Boolean)
      .join(" · ");
    let values: number[] = [];
    if (bounds) {
      const steps = integer && high - low <= 4 ? Math.floor(high - low) : 4;
      const middle = Array.from(
        { length: steps + 1 },
        (_, i) => low + (i * (high - low)) / (steps || 1),
      );
      values = [
        ...new Set(
          middle.map((n) => (integer ? Math.round(n) : Number(n.toPrecision(6)))).filter(accepts),
        ),
      ];
    }
    return {
      values,
      accepts,
      hint,
      decimal: !integer,
      closed: bounds && integer && high - low <= 4,
    };
  }
  const { call, args } = group;
  if (!call) return;
  if (call === "numpy/channel_plane" && arg === "index") {
    const n =
      group.inputShape?.[2] ?? group.planes?.length ?? colorChannels(group.colorSpace)?.length;
    if (!n || n > 16) return;
    return {
      values: Array.from({ length: n }, (_, i) => i),
      accepts: (v) => Number.isInteger(v) && v >= 0 && v < n,
      closed: true,
      label: (i) => i + " · " + componentName(group.colorSpace, i, group.planes),
      hint: t("tune.channels", { last: n - 1 }),
    };
  }
  if (call === "numpy/mean_axes" && arg === "axis" && group.inputShape?.length === 2) {
    return {
      values: [0, 1],
      accepts: (v) => Number.isInteger(v) && v >= -2 && v <= 1,
      label: (i) => t(i === 0 ? "tune.columns" : "tune.rows"),
      hint: t("tune.axes"),
    };
  }
  if (call === "GaussianBlur/default" && arg === "borderType") {
    return {
      values: [0, 1, 2, 4],
      accepts: (v) => [0, 1, 2, 4, 16, 17, 18, 20].includes(v),
      label: (i) => t(`tune.border.${i}`),
      hint: t("tune.borderKinds"),
    };
  }
  if (call.startsWith("Canny/image") && arg === "apertureSize") {
    return {
      values: [3, 5, 7],
      accepts: (v) => [3, 5, 7].includes(v),
      closed: true,
      hint: t("tune.aperture"),
      stride: 2,
    };
  }
  const adaptive = call.startsWith("adaptiveThreshold/") && arg === "blockSize";
  if (!adaptive && arg.split(".")[0] !== "ksize") return;
  const median = call === "medianBlur/default",
    blur = call === "GaussianBlur/default",
    sobel = call.startsWith("Sobel/"),
    laplace = call.startsWith("Laplacian/");
  if (!adaptive && !median && !blur && !sobel && !laplace) return;

  const order = sobel ? Math.max(Number(args.dx ?? 0), Number(args.dy ?? 0)) : 0;
  const min =
    adaptive || call.startsWith("Sobel/xy") ? 3 : order > 2 ? 2 * Math.floor(order / 2) + 1 : 1;
  const max =
    sobel || laplace
      ? 31
      : median && group.inputType && (group.inputType !== "uint8" || group.inputShape?.[2] === 2)
        ? 5
        : undefined;
  const auto =
    blur && Number(args.sigmaX) > 0 && (arg !== "ksize.1" || Number(args.sigmaY ?? 0) >= 0);
  const scharr = /^Sobel\/[xy](?:_|$)/.test(call);
  const accepts = (v: number) =>
    Number.isInteger(v) &&
    ((v >= min && v % 2 === 1 && (!max || v <= max)) ||
      (auto && v === 0) ||
      (scharr && (v === 0 || v === -1)));
  const values = [...(auto ? [0] : []), ...[1, 3, 5, 7].map((n) => n + min - 1).filter(accepts)];
  return {
    values,
    accepts,
    stride: 2,
    hint:
      (max ? t("tune.oddBound", { min, max }) : t("tune.odd", { min })) +
      (auto ? " · " + t("tune.auto") : "") +
      (scharr ? " · 0 / -1" : ""),
  };
}
