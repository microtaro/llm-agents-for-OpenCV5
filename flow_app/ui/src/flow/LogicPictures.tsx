import { useState, type ReactNode } from "react";
import { ArrowRight, Expand } from "lucide-react";
import type { DatasetImage } from "@/api/types";
import { thumbnailUrl, imageUrl } from "@/api/client";
import { ZoomBox, ZoomGroup } from "@/components/ZoomBox";
import { Dialog } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { useExampleText } from "@/i18n/exampleText";
import { FlowImage } from "./FlowImage";
import { OutcomeFrame } from "./OutcomePicture";
import { LookValue, lookValue } from "./LookValue";
import { viewportKey, type Port } from "./inspection";
import type { FlowLook } from "./flowData";
import { zoomRegion, type Box, type Result } from "./outcomes";

type Frame = {
  name: string;
  draw: (large: boolean) => ReactNode;
  space?: string;
  empty?: boolean;
  bounds?: Box;
  shape?: number[];
};

function illustration(
  port: Port | undefined,
  image: DatasetImage,
  look: FlowLook | null,
  name: string,
): Frame | undefined {
  if (!port) return;
  const space = viewportKey(port, look, image);
  if (port.original)
    return {
      name: t("logic.input"),
      space,
      draw: (large) => (
        <FlowImage
          src={large ? imageUrl(image.image_id) : thumbnailUrl(image.image_id, 560)}
          draggable={false}
          className="size-full object-contain"
          alt={image.name}
        />
      ),
    };
  const item = lookValue(look, port.ref, port.spec);
  if (!item.file && !item.boxes) return;
  return {
    name,
    space,
    empty: item.mask && item.empty,
    bounds: item.boxes?.length === 1 ? item.boxes[0] : undefined,
    shape: item.boxes && [image.height, image.width],
    draw: (large) => (
      <LookValue
        item={{ ...item, preview: undefined, text: "" }}
        image={image}
        large={large}
        inspect
        miniature={!large}
        previewSize={560}
      />
    ),
  };
}

function cropFor(frame: Frame) {
  if (!frame.bounds || !frame.shape) return;
  const { x, y, scale } = zoomRegion(400, 300, frame.shape, frame.bounds);
  if (scale <= 1) return;
  return {
    transform: `translate(${x / 4}%, ${y / 3}%) scale(${scale})`,
    transformOrigin: "top left",
  };
}

function logicCaption(port: Port | undefined, fallback: string) {
  const label = port?.spec?.info && port.spec.does;
  return port?.result || (label && label.length <= 18 ? label : fallback);
}

function LogicPair({ left, right, title }: { left?: Frame; right: Frame; title: string }) {
  const [open, setOpen] = useState(false);
  const linked = left?.space && left.space === right.space;
  const crop = linked ? cropFor(right) : undefined;
  function pane(frame: Frame, large: boolean) {
    return (
      <figure>
        <div className="logic-raster">
          <ZoomBox
            className="size-full"
            label={frame.name}
            onOpen={large ? undefined : () => setOpen(true)}
          >
            {!large && crop ? (
              <span className="block size-full" style={crop}>
                {frame.draw(false)}
              </span>
            ) : (
              frame.draw(large)
            )}
          </ZoomBox>
          {!large && <Expand size={21} aria-hidden />}
          {frame.empty && <span className="logic-empty">{t("logic.noPixels")}</span>}
        </div>
        <figcaption>{frame.name}</figcaption>
      </figure>
    );
  }
  const pair = (large: boolean) => {
    const frames = (
      <div className="logic-pair" data-large={large}>
        {left && pane(left, large)}
        {left && <ArrowRight className="logic-arrow" size={16} aria-hidden />}
        {pane(right, large)}
      </div>
    );
    return linked ? <ZoomGroup>{frames}</ZoomGroup> : frames;
  };
  return (
    <>
      {pair(false)}
      <Dialog full open={open} onOpenChange={setOpen} title={title}>
        {open && pair(true)}
      </Dialog>
    </>
  );
}

export function LogicPictures({
  image,
  datasetId,
  look,
  saved,
  run,
  output,
  title,
  inputPort,
  outputPort,
  overview,
}: {
  image: DatasetImage;
  datasetId: string;
  look: FlowLook | null;
  saved?: Result;
  run?: string;
  output: string;
  title: string;
  inputPort?: Port;
  outputPort?: Port;
  overview: boolean;
}) {
  const word = useExampleText();
  const source: Port = { original: true, ref: "image" };
  const left = illustration(
    overview ? source : inputPort,
    image,
    look,
    word(logicCaption(inputPort, t("inspect.before"))),
  );
  const value = saved?.outputs[output];
  const shape = value?.shape;
  const aligned =
    value?.marks ||
    (shape?.[0] === image.height &&
      shape[1] === image.width &&
      (!value?.frame || value.frame === "camera"));
  const right: Frame | undefined =
    overview && saved
      ? {
          name: title,
          shape: [image.height, image.width],
          bounds: value?.marks?.length === 1 ? value.marks[0].xywh : value?.mask?.bounds,
          space: aligned ? left?.space : undefined,
          empty: value?.mask?.foreground === 0,
          draw: (large) => (
            <OutcomeFrame
              datasetId={datasetId}
              image={image}
              layer={{ result: saved, run }}
              name={output}
              compact={!large}
              overlay={false}
              samples={false}
              palette={{}}
              item={0}
            />
          ),
        }
      : illustration(
          outputPort,
          image,
          look,
          overview ? title : word(logicCaption(outputPort, t("inspect.after"))),
        );
  if (!right) return null;
  return (
    <LogicPair
      key={JSON.stringify([image.image_id, run, title, inputPort?.ref, outputPort?.ref])}
      left={left}
      right={right}
      title={title}
    />
  );
}
