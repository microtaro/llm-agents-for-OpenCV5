import { ZoomBox } from "@/components/ZoomBox";
import { RegionValues } from "@/flow/RegionValues";
import { indexCaption, valueCaption } from "@/flow/arrayPart";
import { colorQuery, componentName } from "@/flow/ChannelChoice";
import { signedQuery } from "@/flow/SignedScale";
import { resultFile } from "@/flow/outcomes";
import { useState } from "react";
import { Scan } from "lucide-react";
import { imageUrl } from "@/api/client";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import type { LookingAt } from "@/lib/talk";

export function PointedImage({
  looking,
  preview = false,
}: {
  looking: LookingAt;
  preview?: boolean;
}) {
  const { flow, image_id, pointed } = looking;
  if (!image_id) return null;
  const f = flow?.output_frame;
  const after = flow?.result?.selected_values,
    before = flow?.compared_with?.selected_values;
  return (
    <>
      {flow?.array_part && after && (
        <span
          className="flex max-w-full flex-col rounded border border-line bg-sheet px-2 py-1 text-small tabular-nums [overflow-wrap:anywhere]"
          data-sent-range
        >
          <b>
            {flow.output} ·{" "}
            {flow.plane != null ? t("planes.number", { n: flow.plane + 1 }) + " · " : ""}
            {indexCaption(flow.array_part, after.mode === "graph")}
          </b>
          <span>
            {before ? valueCaption(before) + " → " : ""}
            {valueCaption(after)}
          </span>
        </span>
      )}
      {!!pointed?.length && (
        <PointedView
          preview={preview}
          name={looking.image_name ?? image_id}
          src={imageUrl(image_id)}
          pointed={pointed}
        />
      )}
      {flow?.run && f && flow.output && !!flow.output_boxes?.length && (
        <PointedView
          preview={preview}
          name={
            flow.output +
            (flow.item != null ? " #" + (flow.item + 1) : "") +
            (flow.channel == null ? "" : " · " + componentName(f.color_space, flow.channel))
          }
          frame={f}
          channel={flow.channel}
          src={
            resultFile(f.dataset, flow.run, image_id, flow.output, flow.item ?? 0, "preview") +
            colorQuery(f.color_space, flow.channel) +
            signedQuery(flow.signed_limit)
          }
          pointed={flow.output_boxes.map((xywh) => ({ xywh }))}
        />
      )}
    </>
  );
}

function PointedView({
  preview,
  name,
  pointed,
  src,
  frame,
  channel,
}: {
  preview: boolean;
  channel?: number;
  name: string;
  pointed: { xywh: number[] }[];
  src: string;
  frame?: NonNullable<LookingAt["flow"]>["output_frame"];
}) {
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState<number[]>();
  const [missing, setMissing] = useState(false);
  const n = pointed.length;
  const recall = t(frame ? "pin.outputRecall" : "pin.recall", { n });
  const picture = (scale: number, small = false) => (
    <>
      {!missing ? (
        <img
          className={
            small ? "block size-full object-contain" : "block max-h-[58vh] w-full object-contain"
          }
          loading={small ? "lazy" : "eager"}
          alt={name}
          src={src}
          onLoad={(e) =>
            setSize(
              frame
                ? [frame.width, frame.height]
                : [e.currentTarget.naturalWidth, e.currentTarget.naturalHeight],
            )
          }
          onError={() => setMissing(true)}
        />
      ) : (
        <p className="p-3 text-body text-white">{t("out.loadFailed")}</p>
      )}
      {!!size && !missing && (
        <svg
          data-pointed-history={small ? undefined : ""}
          data-plan-boxes={small ? "" : undefined}
          viewBox={`0 0 ${size[0]} ${size[1]}`}
          className="absolute inset-0 size-full"
        >
          {pointed.map(({ xywh: [x, y, w, h] }, i) => {
            const unit = Math.max(...size) / (small ? 12 : 40) / scale;
            return (
              <g key={i}>
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  fill="#fcd34d1c"
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={(small ? 2 : 3) / scale}
                  stroke="#fcd34d"
                />
                <text
                  x={x + unit * 0.22}
                  y={y < unit * 1.5 ? y + unit * 1.2 : y - unit * 0.3}
                  fontSize={unit}
                  fontWeight="bold"
                  paintOrder="stroke"
                  stroke="#111827"
                  strokeWidth={unit * 0.23}
                  fill="#fcd34d"
                >
                  {i + 1}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </>
  );
  return (
    <>
      <button
        type="button"
        aria-label={recall}
        title={preview ? name + " · " + recall : undefined}
        className={
          preview
            ? "relative block h-24 w-40 shrink-0 cursor-zoom-in overflow-hidden rounded border border-line bg-[#192233] hover:border-action"
            : "inline-flex items-center gap-1 rounded border border-line bg-sheet px-2 py-1 text-small text-action hover:border-action"
        }
        onClick={() => setOpen(true)}
      >
        {preview ? (
          picture(1, true)
        ) : (
          <>
            <Scan size={14} />
            {recall}
          </>
        )}
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={name} wide>
        <div className="flex flex-col gap-2 p-3">
          <ZoomBox label={name} className="rounded-sm bg-[#192233]">
            {(scale) => picture(scale)}
          </ZoomBox>
          <div className="flex flex-wrap gap-3 text-small tabular-nums">
            {pointed.map(({ xywh: [x, y, width, height] }, i) => (
              <span key={i}>
                <b>{i + 1}</b>　{t("point.box", { x, y, width, height })}
                {frame?.region_values?.[i] && (
                  <RegionValues
                    stats={frame.region_values[i]}
                    space={frame.color_space}
                    channel={channel}
                  />
                )}
              </span>
            ))}
          </div>
        </div>
      </Dialog>
    </>
  );
}
