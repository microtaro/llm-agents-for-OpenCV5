import { components, colorChannels } from "./ChannelChoice";
import { useState } from "react";
import { t } from "@/i18n";
import type { FlowGraph } from "./flowGraph";
import type { FlowLook } from "./flowData";
import type { ArgGroup } from "./ArgRows";
import { useArgumentFocus, ParameterSource, SavedReset } from "./StudyPanel";
import { RangeBox } from "./RangeBox";
import { heldValues, movedKey, movedList, indexedArgument } from "./flowRanges";
import type { FlowSweep } from "./flowSweep";

export function byteInput(
  graph: FlowGraph | undefined | null,
  look: FlowLook | null | undefined,
  step: string,
) {
  return (
    graph?.edges.some(
      (e) =>
        e.target === step &&
        e.port === "src" &&
        (look?.input_types?.[e.label]?.dtype === "uint8" ||
          look?.steps.some((record) => record.values?.[e.label]?.[0]?.dtype === "uint8")),
    ) ?? false
  );
}

export function sourceSpace(
  graph: FlowGraph | undefined | null,
  look: FlowLook | null | undefined,
  step: string,
) {
  const input = graph?.edges?.find((e) => e.target === step && e.port === "src");
  const source =
    input &&
    (look?.input_types?.[input.label] ??
      look?.steps.find((s) => s.values?.[input.label]?.[0])?.values?.[input.label]?.[0]);
  return {
    inputShape: source?.shape,
    inputType: source?.dtype,
    colorSpace: input && look?.color_spaces?.[input.label],
    planes: input && look?.plane_sources?.[input.label],
  };
}

type Bounds = { lowerb: number[]; upperb: number[] };
type Change = (at: string, arg: string, n: number | null) => void;

export function channelsOf(group: ArgGroup, moved: Record<string, number>) {
  const space = group.colorSpace ?? (group.call === "inRange/bgr" ? "bgr" : undefined);
  if (group.call !== "inRange/bgr" && group.call !== "inRange/scalar_scalar") return;
  const allowed = ["bgr", "rgb", "hsv", "hls", "hsv_full", "hls_full"];
  const colors =
    space && allowed.includes(space)
      ? components[space as keyof typeof components]
      : group.planes?.map(([s, i]) => (allowed.includes(s) ? colorChannels(s)?.[i] : undefined));
  if (!colors || colors.length < 2 || colors.some((c) => c == null)) return;
  if (!Array.isArray(colors) || Object.keys(group.args).length !== 2) return;
  const args = group.args as Bounds;
  for (const key of ["lowerb", "upperb"] as const) {
    if (
      !Array.isArray(args[key]) ||
      args[key].length !== colors.length ||
      !args[key].every(Number.isFinite)
    )
      return;

    if (moved[movedKey(group.at, key)] !== undefined || group.marks.some((m) => m.arg === key))
      return;
  }
  return colors.map((channel, i) => {
    function bound(key: keyof Bounds) {
      const arg = key + "." + i;
      const base = args[key][i];
      const tried = moved[movedKey(group.at, arg)];
      return { key, arg, base, tried, value: tried ?? base };
    }
    const low = bound("lowerb"),
      high = bound("upperb");
    return { channel, low, high, inverted: low.value > high.value };
  });
}

type ColorChannel = NonNullable<ReturnType<typeof channelsOf>>[number];

export function swatchFor(rows: ColorChannel[]) {
  if (
    rows.length !== 3 ||
    rows.map((c) => c.channel).join(",") !== "blue,green,red" ||
    rows.some((c) => c.inverted || c.low.value < 0 || c.high.value > 255)
  )
    return;
  const mid = rows.map((c) => Math.round((c.low.value + c.high.value) / 2));
  return "rgb(" + mid.reverse().join(", ") + ")";
}

type Props = {
  group: ArgGroup;
  moved: Record<string, number>;
  images?: number;
  onMove: Change;
  onSweep?: (at: string, arg: string, values: number[]) => Promise<FlowSweep>;
};
export function ColorBounds(props: Props) {
  const rows = channelsOf(props.group, props.moved);
  if (!rows) return null;
  const color = props.group.byteThreshold && swatchFor(rows);
  return (
    <div className="flex flex-col gap-2 text-small" data-colors={props.group.at}>
      {color && (
        <div className="flex items-center gap-2">
          <span
            className="h-6 w-12 rounded border border-line"
            data-swatch={color}
            style={{ backgroundColor: color }}
          />
          {t("bounds.middle")}
        </div>
      )}
      {rows.map((channel) => (
        <fieldset
          key={channel.low.arg}
          className="flex min-w-0 flex-col gap-1.5 rounded-md border border-line p-2"
        >
          <legend className="px-1 font-semibold">{t(`bounds.${channel.channel}`)}</legend>
          <ColorLimit {...props} channel={channel} low />
          <ColorLimit {...props} channel={channel} low={false} />
          {channel.inverted && (
            <p role="alert" className="text-processing-ink">
              {t("bounds.inverted")}
            </p>
          )}
        </fieldset>
      ))}
    </div>
  );
}

function ColorLimit({
  channel,
  low,
  group,
  moved,
  images,
  onMove,
  onSweep,
}: Props & { channel: ColorChannel; low: boolean }) {
  const { arg, base, tried, value } = low ? channel.low : channel.high;
  const target = useArgumentFocus(group.at, arg);
  const label = t(low ? "bounds.low" : "bounds.high");
  const caption = t(`bounds.${channel.channel}`) + " " + label;
  const [edit, setEdit] = useState<string | null>(null);
  const mark = group.marks.find((m) => m.arg === arg);
  const byte = !!group.byteThreshold && Number.isInteger(base) && base >= 0 && base <= 255;
  const commit = (raw: string) => {
    setEdit(null);
    if (!raw.trim() || !Number.isFinite(Number(raw))) return;
    const v = Number(raw);
    if (v !== value) onMove(group.at, arg, v === base ? null : v);
  };
  return (
    <div {...target} className="flex flex-col gap-1" data-channel-arg={arg}>
      <div className="flex items-center gap-1.5 tabular-nums" title={arg}>
        <span>
          {label}
          {target["data-review-target"] && " · " + indexedArgument(arg)}
        </span>
        {byte && (
          <input
            type="range"
            className="w-10 min-w-0 flex-1 accent-action"
            aria-label={t("bounds.slider", { name: caption })}
            min={0}
            max={255}
            step={1}
            value={edit || value}
            onChange={(e) => setEdit(e.target.value)}
            onPointerUp={(e) => commit(e.currentTarget.value)}
            onPointerCancel={() => setEdit(null)}
            onKeyUp={(e) => commit(e.currentTarget.value)}
            onBlur={(e) => {
              if (edit !== null) commit(e.currentTarget.value);
            }}
          />
        )}
        <input
          className="ml-auto w-[4.4rem] rounded border border-line bg-sheet px-1 py-0.5 text-right"
          type="number"
          step={Number.isInteger(base) ? 1 : "any"}
          value={edit ?? value}
          aria-label={caption}
          onChange={(e) => setEdit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit(e.currentTarget.value);
            if (e.key === "Escape") {
              e.stopPropagation();
              setEdit(null);
            }
          }}
          onBlur={(e) => commit(e.currentTarget.value)}
        />
      </div>
      <ParameterSource at={group.at} arg={arg} />
      <span className="text-small text-muted-foreground">
        {byte ? t("study.pixels") : t("study.domain") + " " + t("study.unknown")}
      </span>
      {mark && (
        <span className="text-muted-foreground">
          {t("flow.args.range", { low: mark.low, high: mark.high })}
        </span>
      )}
      {tried !== undefined && (
        <div className="flex items-center gap-2">
          <span className="text-action">
            {t("flow.args.moved", { from: String(base), value: tried })}
          </span>
          <SavedReset at={group.at} arg={arg} undo={() => onMove(group.at, arg, null)} />
        </div>
      )}
      {onSweep && (
        <RangeBox
          arg={arg}
          caption={caption}
          tuning={{ [group.at]: { space: group.colorSpace, planes: group.planes } }}
          now={base}
          moved={tried}
          images={images}
          byte={byte}
          stride={mark?.stride}
          others={heldValues(movedList(moved), group.at, arg)}
          onSweep={(key, values) => onSweep(group.at, key, values)}
        />
      )}
    </div>
  );
}
