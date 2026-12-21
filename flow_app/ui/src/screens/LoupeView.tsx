import { useExampleText } from "@/i18n/exampleText";
import { useEffect, useRef } from "react";
import { imageUrl } from "@/api/client";
import type { GalleryItem } from "@/api/types";
import { fitInside, objectAt } from "@/lib/boxes";
import { Shapes } from "@/components/Shapes";
import { useDisplay } from "@/lib/display";
import { useViewArea, useZoomPan } from "@/lib/useZoomPan";

export function LoupeView({
  item,
  colors,
  selected = null,
  onSelect,
  src,
  marked = null,
}: {
  item: GalleryItem;
  colors: Record<string, string>;

  selected?: string | null;

  onSelect?: (id: string | null) => void;

  src?: string;

  marked?: { box: [number, number, number, number]; label: string } | null;
}) {
  const word = useExampleText();
  const zoom = useZoomPan<HTMLDivElement>();
  const box = useRef<HTMLDivElement | null>(null);

  const area = useViewArea(box);
  const { width, height } = item.image;
  const { reset } = zoom;

  const fitted = fitInside(area.width, area.height, item.image.width, item.image.height);
  const { epoch } = useDisplay();
  useEffect(() => reset(), [item.image.id, epoch, reset]);

  return (
    <>
      <div className="flex flex-1 px-5 pb-4 pt-4">
        <div
          ref={(element) => {
            zoom.ref.current = element;
            box.current = element;
          }}
          onPointerDown={zoom.onPointerDown}
          onPointerMove={zoom.onPointerMove}
          onPointerCancel={zoom.onPointerUp}
          onPointerUp={(event) => {

            if (zoom.onPointerUp() || !onSelect) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const x =
              (((event.clientX - rect.left - zoom.view.x) / zoom.view.scale - fitted.left) /
                fitted.width) *
              width;
            const y =
              (((event.clientY - rect.top - zoom.view.y) / zoom.view.scale - fitted.top) /
                fitted.height) *
              height;
            onSelect(objectAt(item.annotations, x, y));
          }}
          onDoubleClick={zoom.reset}
          className="relative w-full touch-none overflow-hidden bg-backdrop"
          style={{ height: area.height }}
        >
          <div
            className="absolute inset-0 origin-top-left"
            style={{
              transform: `translate(${zoom.view.x}px, ${zoom.view.y}px) scale(${zoom.view.scale})`,
            }}
          >
            <div
              className="absolute"
              style={{
                left: fitted.left,
                top: fitted.top,
                width: fitted.width,
                height: fitted.height,
              }}
            >
              <img
                src={src ?? imageUrl(item.image.id)}
                alt={item.image.name}
                draggable={false}
                className="block size-full"
              />
              <Shapes
                selected={selected}
                onTag={onSelect}
                width={width}
                height={height}
                annotations={item.annotations}
                colors={colors}
                shownHeight={fitted.height}
                zoom={zoom.view.scale}
              />
              {marked && (
                <div
                  className="pointer-events-none absolute border-dashed border-action"
                  style={{
                    left: (marked.box[0] * fitted.width) / width,
                    top: (marked.box[1] * fitted.height) / height,
                    width: (marked.box[2] * fitted.width) / width,
                    height: (marked.box[3] * fitted.height) / height,

                    borderWidth: 2 / zoom.view.scale,
                  }}
                >
                  { }
                  <span
                    className="absolute top-full left-0 origin-top-left rounded-sm bg-action px-1 text-note whitespace-nowrap text-fill-ink"
                    style={{ transform: `scale(${1 / zoom.view.scale})` }}
                  >
                    {word(marked.label)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
